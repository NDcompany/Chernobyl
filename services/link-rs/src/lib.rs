//! Reaches the PC from anywhere without an open port, an account or a server of ours: the PC
//! hosts a private Tor onion address, the phone opens it. Both ends are plain local TCP, so
//! the companion and the app's WebSocket stay as they are.
//!
//! Nothing here is trusted: the pairing key encrypts every message between app and companion
//! (ADR-011). The companion must run with `requireE2e`, because these connections arrive from
//! this PC itself.
use anyhow::{bail, Context, Result};
use arti_client::{config::TorClientConfigBuilder, DataStream, TorClient};
use futures::{stream::FuturesUnordered, StreamExt};
use safelog::DisplayRedacted;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::copy_bidirectional,
    net::{TcpListener, TcpStream},
    sync::{Mutex, Semaphore},
    time::{interval, timeout},
};
use tokio_util::{compat::FuturesAsyncReadCompatExt, sync::CancellationToken};
use tor_cell::relaycell::msg::{Connected, End};
use tor_hsservice::{config::OnionServiceConfigBuilder, handle_rend_requests};
use tor_rtcompat::PreferredRuntime;

pub type Tor = Arc<TorClient<PreferredRuntime>>;

/// The port the onion address answers on. Any number works, it only has to be the same on both ends.
const PORT: u16 = 80;
/// One PC serves a handful of phones; more than this at once is not a phone.
const MAX_CONNECTIONS: usize = 32;

/// A connection takes 2 to 5 s once the network is joined; after this long another attempt starts.
const ANOTHER_AFTER: Duration = Duration::from_secs(6);
const MAX_TRIES: usize = 4;
/// The app's own limit for this connection (`ONION_OPEN_TIMEOUT_MS`): nobody waits after it.
const GIVE_UP: Duration = Duration::from_secs(60);

/// Joins the network. The first time takes about ten seconds, later about two.
pub async fn join(dir: &Path) -> Result<Tor> {
    let tor = client(dir)?;
    tor.bootstrap().await?;
    Ok(tor)
}

fn client(dir: &Path) -> Result<Tor> {
    // deprecated only for lacking post-quantum key exchange; this layer carries sealed frames
    #[allow(deprecated)]
    rustls::crypto::ring::default_provider()
        .install_default()
        .ok();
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
    let mut streams = Box::pin(handle_rend_requests(requests));
    while let Some(request) = streams.next().await {
        let Ok(place) = room.clone().try_acquire_owned() else {
            request.reject(End::new_misc()).await.ok();
            continue;
        };
        tokio::spawn(async move {
            let _place = place;
            let Ok(mut local) = TcpStream::connect(("127.0.0.1", port)).await else {
                request.reject(End::new_misc()).await.ok();
                return;
            };
            local.set_nodelay(true).ok();
            if let Ok(remote) = request.accept(Connected::new_empty()).await {
                copy_bidirectional(&mut remote.compat(), &mut local)
                    .await
                    .ok();
            }
        });
    }
    bail!("the onion service ended")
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
                        if let Ok(Ok(remote)) = timeout(GIVE_UP, me.dial(&address)).await {
                            copy_bidirectional(&mut remote.compat(), &mut local)
                                .await
                                .ok();
                        }
                    };
                    tokio::select! { _ = gone.cancelled() => {}, _ = work => {} }
                });
            }
        });
        Ok(port)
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
        let (tor, gone) = {
            let mut now = self.now.lock().await;
            if now.tor.is_none() {
                now.tor = Some(client(&self.dir)?);
            }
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
                    tries.push(async move { tor.connect((address, PORT)).await.map(|s| (tor, s)) });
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
