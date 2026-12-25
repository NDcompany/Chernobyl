//! Reaches the PC from anywhere without an open port, an account or a server of ours: the PC
//! hosts a private Tor onion address, the phone opens it. Both ends are plain local TCP, so
//! the companion and the app's WebSocket stay as they are.
//!
//! Tor is slow, so a connection moves to a direct line between the two when there is a way for
//! one ([`direct`], ADR-031).
//!
//! Nothing here is trusted: the pairing key encrypts every message between app and companion
//! (ADR-011). The companion must run with `requireE2e`, because these connections arrive from
//! this PC itself.
mod direct;

use anyhow::{bail, Context, Result};
use arti_client::{config::TorClientConfigBuilder, DataStream, TorClient};
use futures::{stream::FuturesUnordered, StreamExt};
use safelog::DisplayRedacted;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{copy_bidirectional, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{Mutex, Semaphore},
    time::{interval, timeout},
};
use tokio_util::{compat::FuturesAsyncReadCompatExt, sync::CancellationToken};
use tor_cell::relaycell::msg::{Connected, End};
use tor_hsservice::{config::OnionServiceConfigBuilder, handle_rend_requests};
use tor_proto::stream::IncomingStreamRequest;
use tor_rtcompat::PreferredRuntime;

pub type Tor = Arc<TorClient<PreferredRuntime>>;

/// The port for plain bytes: what both ends spoke before the direct line, which has its own.
const PORT: u16 = 80;
/// One PC serves a handful of phones; more than this at once is not a phone.
const MAX_CONNECTIONS: usize = 32;

/// A connection takes 2 to 5 s once the network is joined; after this long another attempt starts.
const ANOTHER_AFTER: Duration = Duration::from_secs(6);
const MAX_TRIES: usize = 4;
/// The app's own limit for this connection (`ONION_OPEN_TIMEOUT_MS`): nobody waits after it.
const GIVE_UP: Duration = Duration::from_secs(60);
/// A direct line that broke sooner than this is not tried again until the phone changes network.
const STEADY: Duration = Duration::from_secs(120);

/// Joins the network. The first time takes about ten seconds, later about two.
pub async fn join(dir: &Path) -> Result<Tor> {
    let tor = client(dir)?;
    tor.bootstrap().await?;
    Ok(tor)
}

/// Deprecated only for lacking post-quantum key exchange; this layer carries sealed frames.
#[allow(deprecated)]
fn ring() -> rustls::crypto::CryptoProvider {
    rustls::crypto::ring::default_provider()
}

fn client(dir: &Path) -> Result<Tor> {
    ring().install_default().ok();
    let mut cfg = TorClientConfigBuilder::from_directories(dir.join("state"), dir.join("cache"));
    // Android's app folder is private to the app, but its parents belong to the system,
    // which the permission check cannot know.
    if cfg!(target_os = "android") {
        cfg.storage().permissions().dangerously_trust_everyone();
    }
    Ok(TorClient::builder()
        .config(cfg.build()?)
        .create_unbootstrapped()?)
}

/// PC side: hosts the address kept in `dir` and hands every connection to `127.0.0.1:port`.
/// `found` gets the address as soon as it is known. Returns only when the service ends.
pub async fn host(tor: &Tor, port: u16, found: impl FnOnce(String)) -> Result<()> {
    let cfg = OnionServiceConfigBuilder::default()
        .nickname("chernobyl".parse()?)
        .build()?;
    let (service, requests) = tor
        .launch_onion_service(cfg)?
        .context("the onion service is switched off")?;
    found(
        service
            .onion_address()
            .context("no address")?
            .display_unredacted()
            .to_string(),
    );
    let room = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    let tickets = direct::Tickets::default();
    let mut streams = Box::pin(handle_rend_requests(requests));
    while let Some(request) = streams.next().await {
        let tickets = tickets.clone();
        let Ok(place) = room.clone().try_acquire_owned() else {
            request.reject(End::new_misc()).await.ok();
            continue;
        };
        tokio::spawn(async move {
            let _place = place;
            let framed = matches!(request.request(), IncomingStreamRequest::Begin(b) if b.port().get() == direct::PORT);
            let Ok(mut local) = TcpStream::connect(("127.0.0.1", port)).await else {
                request.reject(End::new_misc()).await.ok();
                return;
            };
            local.set_nodelay(true).ok();
            let Ok(remote) = request.accept(Connected::new_empty()).await else {
                return;
            };
            let mut remote = remote.compat();
            if !framed {
                copy_bidirectional(&mut remote, &mut local).await.ok();
            } else if greet(&mut remote).await.is_ok() {
                direct::carry(remote, local, direct::Side::Pc(tickets), direct::STUN).await;
            }
        });
    }
    bail!("the onion service ended")
}

/// Both sides say that they know the frames of the direct line. A PC of an older version answers
/// something else, or nothing.
async fn greet(remote: &mut (impl AsyncRead + AsyncWrite + Unpin)) -> Result<()> {
    remote.write_all(direct::HELLO).await?;
    remote.flush().await?;
    let mut said = *direct::HELLO;
    timeout(Duration::from_secs(10), remote.read_exact(&mut said)).await??;
    anyhow::ensure!(&said == direct::HELLO, "an older version");
    Ok(())
}

/// Phone side: ports on this device that lead to onion addresses.
pub struct Guest {
    dir: PathBuf,
    now: Mutex<Now>,
    ports: Mutex<HashMap<String, u16>>,
}

/// The client in use, and the signal that ends everything that runs over it.
#[derive(Default)]
struct Now {
    tor: Option<Tor>,
    gone: CancellationToken,
    /// PCs of an older version, without the direct line.
    old: HashSet<String>,
    /// PCs whose direct line broke soon on this network: Tor is steadier.
    shaky: HashSet<String>,
}

impl Guest {
    pub fn new(dir: &Path) -> Arc<Self> {
        Arc::new(Self {
            dir: dir.into(),
            now: Mutex::default(),
            ports: Mutex::default(),
        })
    }

    /// The local port that leads to `address`; the same address always gets the same port.
    /// The network is joined when the port is first used.
    pub async fn open(self: &Arc<Self>, address: &str) -> Result<u16> {
        if !is_onion(address) {
            bail!("not an onion address");
        }
        let mut ports = self.ports.lock().await;
        if let Some(port) = ports.get(address) {
            return Ok(*port);
        }
        let door = TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = door.local_addr()?.port();
        ports.insert(address.into(), port);
        let (me, address) = (self.clone(), address.to_string());
        tokio::spawn(async move {
            loop {
                let Ok((mut local, _)) = door.accept().await else {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    continue;
                };
                local.set_nodelay(true).ok();
                let (me, address) = (me.clone(), address.clone());
                tokio::spawn(async move {
                    let gone = me.now.lock().await.gone.clone();
                    let work = async {
                        // dropping `local` on failure closes it, and the app tries again
                        let Ok(Ok(remote)) = timeout(GIVE_UP, me.dial(&address)).await else {
                            return;
                        };
                        let mut remote = remote.compat();
                        if me.is_old(&address).await {
                            copy_bidirectional(&mut remote, &mut local).await.ok();
                        } else if greet(&mut remote).await.is_err() {
                            me.now.lock().await.old.insert(address.clone());
                            if let Ok(Ok(remote)) = timeout(GIVE_UP, me.dial(&address)).await {
                                copy_bidirectional(&mut remote.compat(), &mut local)
                                    .await
                                    .ok();
                            }
                        } else {
                            me.carry(remote, local, &address).await;
                        }
                    };
                    tokio::select! { _ = gone.cancelled() => {}, _ = work => {} }
                });
            }
        });
        Ok(port)
    }

    async fn is_old(&self, address: &str) -> bool {
        self.now.lock().await.old.contains(address)
    }

    async fn carry(
        &self,
        remote: impl AsyncRead + AsyncWrite + Send,
        local: TcpStream,
        address: &str,
    ) {
        // the ticket only makes the PC answer at once: without it, it does after 45 s
        let kept = self.dir.join(format!("ticket-{address}"));
        let side = if self.now.lock().await.shaky.contains(address) {
            direct::Side::Stay
        } else {
            direct::Side::Phone(
                std::fs::read_to_string(&kept).ok(),
                Box::new(move |next| drop(std::fs::write(kept, next))),
            )
        };
        let end = direct::carry(remote, local, side, direct::STUN).await;
        if end.broken && end.direct_for.is_some_and(|d| d < STEADY) {
            self.now.lock().await.shaky.insert(address.into());
        }
    }

    /// The device moved to another network: connections over the old one are dead, and what was
    /// learnt while it went away (relays that "cannot be reached", for minutes) is wrong.
    /// The next connection starts with a new client; the directory comes from disk.
    pub async fn moved(&self) {
        std::mem::take(&mut *self.now.lock().await).gone.cancel();
    }

    /// Finds the way to `address` ahead of its first connection, which then joins or reuses it.
    pub fn prepare(self: &Arc<Self>, address: String) {
        let me = self.clone();
        tokio::spawn(async move {
            let gone = me.now.lock().await.gone.clone();
            tokio::select! { _ = gone.cancelled() => {}, _ = timeout(GIVE_UP, me.dial(&address)) => {} }
        });
    }

    /// Connects, starting another attempt every few seconds until one answers: one silent relay
    /// otherwise holds an attempt for a minute, and a plain retry joins that same attempt.
    async fn dial(&self, address: &str) -> Result<DataStream> {
        let port;
        let (tor, gone) = {
            let mut now = self.now.lock().await;
            if now.tor.is_none() {
                now.tor = Some(client(&self.dir)?);
            }
            port = if now.old.contains(address) {
                PORT
            } else {
                direct::PORT
            };
            (now.tor.clone().expect("just set"), now.gone.clone())
        };
        tor.bootstrap().await?;
        let mut tries = FuturesUnordered::new();
        let mut next = interval(ANOTHER_AFTER);
        let (tor, stream) = loop {
            tokio::select! {
                _ = next.tick(), if tries.len() < MAX_TRIES => {
                    // the first one reuses a circuit that still works; the others share nothing with it
                    let tor = if tries.is_empty() { tor.clone() } else { tor.isolated_client() };
                    tries.push(async move { tor.connect((address, port)).await.map(|s| (tor, s)) });
                }
                Some(Ok(won)) = tries.next() => break won,
            }
        };
        let mut now = self.now.lock().await;
        if !gone.is_cancelled() {
            now.tor = Some(tor); // its circuit is the one that works
        }
        Ok(stream)
    }
}

/// `<56 letters a-z and digits 2-7>.onion`, and nothing else: the phone never dials another name.
pub fn is_onion(address: &str) -> bool {
    address.strip_suffix(".onion").is_some_and(|k| {
        k.len() == 56
            && k.bytes()
                .all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b))
    })
}

#[cfg(target_os = "android")]
mod android;

#[cfg(test)]
mod tests {
    #[test]
    fn only_onion_addresses() {
        let k = "a2".repeat(28);
        assert!(super::is_onion(&format!("{k}.onion")));
        for bad in [
            "example.com",
            ".onion",
            &format!("{k}.onion.example.com"),
            &format!("www.{k}.onion"),
            &format!("{}.onion", "A2".repeat(28)),
            &format!("{}.onion", "a1".repeat(28)),
        ] {
            assert!(!super::is_onion(bad), "{bad}");
        }
    }
}
