//! The direct line (ADR-031): a connection that starts over Tor moves to one straight between the
//! phone and the PC as soon as both have found each other, without either end noticing.
//!
//! Over Tor the two sides exchange where they can be reached, a certificate and a secret. The PC
//! knocks, which opens the way through its routers; then the phone calls and they speak QUIC.
//! Tor carries frames (kind, length, bytes); `SWITCH` ends one direction there, and what follows
//! comes over the direct line. When no way opens, everything stays on Tor.
use anyhow::{bail, ensure, Context, Result};
use futures::{stream::FuturesUnordered, StreamExt};
use quinn::{Connection, Endpoint, RecvStream, SendStream};
use rustls::pki_types::{CertificateDer, PrivatePkcs8KeyDer};
use std::{
    collections::VecDeque,
    future::pending,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{
    io::{copy, split, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::{lookup_host, TcpStream, UdpSocket},
    sync::{mpsc, oneshot},
    time::{sleep, timeout},
};

/// The onion port of a PC that knows the direct line. An older one ignores the number and passes
/// the bytes to its companion, which refuses [`HELLO`] as a bad request.
pub const PORT: u16 = 81;
pub const HELLO: &[u8; 13] = b"CHBLINK/2\r\n\r\n";

/// Tell each side its own outside address. The second is asked only when the first is silent.
pub const STUN: &[&str] = &["stun.cloudflare.com:3478", "stun.l.google.com:19302"];

/// The PC tells where it is only on a connection that lived this long, or that brings a ticket from
/// one that did: the companion ends every connection without a paired phone after at most 35 s.
const TRUST_AFTER: Duration = Duration::from_secs(45);
const MAX_TICKETS: usize = 64;
/// How long both sides try to find each other.
const TRY: Duration = Duration::from_secs(12);
/// A knock goes this many steps: past the PC's own routers and its provider's, not as far as the
/// phone's. A router that sees a packet before its own side has sent one refuses all that follow
/// (seen on 2026-12-25 behind three routers in a row, where four steps were enough).
const KNOCK_STEPS: u32 = 6;
/// When that brought nothing, the PC knocks all the way.
const KNOCK_FAR_AFTER: Duration = Duration::from_secs(3);
/// A few interfaces and an outside address per side; more is not a phone.
const MAX_PLACES: usize = 6;

const DATA: u8 = 0;
const NOTE: u8 = 1;
const SWITCH: u8 = 2;

/// Secrets of connections that proved themselves; good until the PC's helper restarts.
pub type Tickets = Arc<Mutex<VecDeque<String>>>;

pub enum Side {
    Pc(Tickets),
    /// The ticket from last time, and who wants to know the next one.
    Phone(Option<String>, Box<dyn FnOnce(&str) + Send>),
    /// Speaks the frames but stays on Tor.
    Stay,
}

enum Out {
    Note(String),
    Direct(SendStream),
}

/// How a direct line ended, for deciding whether to try one again.
#[derive(Default, Debug)]
pub struct Ended {
    pub direct_for: Option<Duration>,
    pub broken: bool,
}

/// Carries `local` over `tor`, and over a direct line once there is one. Returns when it ends.
pub async fn carry(
    tor: impl AsyncRead + AsyncWrite + Send,
    local: TcpStream,
    side: Side,
    stun: &'static [&'static str],
) -> Ended {
    let (from_tor, to_tor) = split(tor);
    let (from_local, to_local) = local.into_split();
    let (say, to_say) = mpsc::channel(4);
    let (heard, notes) = mpsc::channel(4);
    let (found, direct) = oneshot::channel();
    let since = Mutex::new(None);

    let find = async {
        let _keep = match side {
            Side::Pc(tickets) => pc(tickets, say, notes, found, stun).await,
            Side::Phone(ticket, next) => phone(ticket, next, say, notes, found, stun).await,
            Side::Stay => pending().await,
        };
        if _keep.is_ok() {
            *since.lock().expect("lock") = Some(Instant::now());
        }
        pending::<()>().await
    };
    let work = async {
        let mut out = std::pin::pin!(outgoing(from_local, to_tor, to_say));
        let mut back = std::pin::pin!(incoming(from_tor, to_local, heard, direct));
        // what is still on its way in the other direction arrives; a broken line ends both
        let last = Duration::from_secs(5);
        tokio::select! {
            r = &mut out => { r?; timeout(last, back).await.unwrap_or(Ok(())) }
            r = &mut back => { r?; timeout(last, out).await.unwrap_or(Ok(())) }
        }
    };
    let result = tokio::select! { r = work => r, _ = find => Ok(()) };
    let since = since.lock().expect("lock").take();
    Ended {
        direct_for: since.map(|s: Instant| s.elapsed()),
        broken: result.is_err(),
    }
}

async fn frame(to: &mut (impl AsyncWrite + Unpin), kind: u8, body: &[u8]) -> Result<()> {
    let len = u16::try_from(body.len())?.to_be_bytes();
    to.write_all(&[kind, len[0], len[1]]).await?;
    to.write_all(body).await?;
    Ok(to.flush().await?)
}

async fn outgoing(
    mut local: impl AsyncRead + Unpin,
    mut tor: impl AsyncWrite + Unpin,
    mut say: mpsc::Receiver<Out>,
) -> Result<()> {
    let mut buf = vec![0; 16 * 1024];
    loop {
        tokio::select! {
            Some(what) = say.recv() => match what {
                Out::Note(text) => frame(&mut tor, NOTE, text.as_bytes()).await?,
                Out::Direct(mut line) => {
                    // `tor` stays open and idle: its circuit is the way back if the line breaks
                    frame(&mut tor, SWITCH, &[]).await?;
                    copy(&mut local, &mut line).await?;
                    line.finish()?;
                    timeout(Duration::from_secs(3), line.stopped()).await.ok();
                    return Ok(());
                }
            },
            n = local.read(&mut buf) => match n? {
                0 => return Ok(tor.shutdown().await?),
                n => frame(&mut tor, DATA, &buf[..n]).await?,
            }
        }
    }
}

async fn incoming(
    mut tor: impl AsyncRead + Unpin,
    mut local: impl AsyncWrite + Unpin,
    heard: mpsc::Sender<String>,
    direct: oneshot::Receiver<Line>,
) -> Result<()> {
    let mut buf = vec![0; usize::from(u16::MAX)];
    loop {
        let mut head = [0; 3];
        if tor.read(&mut head[..1]).await? == 0 {
            return Ok(local.shutdown().await?);
        }
        tor.read_exact(&mut head[1..]).await?;
        let body = &mut buf[..usize::from(u16::from_be_bytes([head[1], head[2]]))];
        tor.read_exact(body).await?;
        match head[0] {
            DATA => local.write_all(body).await?,
            NOTE => drop(heard.try_send(String::from_utf8_lossy(body).into_owned())),
            SWITCH => {
                let (mut from_line, line) = direct.await?;
                tokio::select! {
                    r = copy(&mut from_line, &mut local) => r?,
                    _ = lost(&mut tor, &line) => bail!("the other side is gone"),
                };
                return Ok(local.shutdown().await?);
            }
            _ => {} // from a newer version
        }
    }
}

/// Returns when the other side is gone. Its end over Tor shows at once, that of the direct line
/// only after its idle time. Tor can also end by itself, so the line is asked before it counts.
async fn lost(tor: &mut (impl AsyncRead + Unpin), line: &Connection) {
    let mut buf = [0; 64];
    while tor.read(&mut buf).await.is_ok_and(|n| n > 0) {}
    let before = line.stats().udp_rx.datagrams;
    if let Ok(mut ask) = line.open_uni().await {
        ask.write_all(&[0]).await.ok();
    }
    sleep(Duration::from_secs(5)).await;
    if line.stats().udp_rx.datagrams != before {
        pending::<()>().await;
    }
}

/* ---------------------------------------------------------------- the two sides */

type Line = (RecvStream, Connection);

type Found = (Endpoint, Connection);

async fn pc(
    tickets: Tickets,
    say: mpsc::Sender<Out>,
    mut notes: mpsc::Receiver<String>,
    found: oneshot::Sender<Line>,
    stun: &[&str],
) -> Result<Found> {
    let mut proven = std::pin::pin!(sleep(TRUST_AFTER));
    loop {
        tokio::select! {
            _ = &mut proven => break,
            note = notes.recv() => {
                let note = note.context("gone")?;
                let known = |t: &str| tickets.lock().expect("lock").iter().any(|k| k == t);
                if note.strip_prefix("ticket ").is_some_and(known) { break }
            }
        }
    }
    let secret = secret()?;
    {
        let mut all = tickets.lock().expect("lock");
        all.truncate(MAX_TICKETS - 1);
        all.push_front(secret.clone());
    }
    let key = rcgen::generate_simple_self_signed([NAME.into()])?;
    let (socket, places) = place(stun).await?;
    let offer = format!("pc {secret} {} {}", hex(key.cert.der()), list(&places));
    say.send(Out::Note(offer)).await?;

    let theirs = timeout(TRY, notes.recv()).await?.context("gone")?;
    let theirs = read_list(theirs.strip_prefix("phone ").context("not an answer")?);
    let knock = Knock::new(&socket, theirs)?;
    knock.near()?;
    let door = endpoint(socket, Some(server(&key)?))?;
    say.send(Out::Note(GO.into())).await?;

    let keep_knocking = async {
        sleep(KNOCK_FAR_AFTER).await;
        loop {
            knock.all();
            sleep(Duration::from_millis(500)).await;
        }
    };
    let answer = async {
        let mut calls = FuturesUnordered::new();
        loop {
            tokio::select! {
                call = door.accept() => {
                    let (call, secret) = (call.context("closed")?, &secret);
                    calls.push(async move {
                        let line = call.await?;
                        let (mut send, mut recv) = line.accept_bi().await?;
                        let mut said = vec![0; secret.len()];
                        recv.read_exact(&mut said).await?;
                        ensure!(said == secret.as_bytes(), "a stranger");
                        send.write_all(&[1]).await?;
                        anyhow::Ok((line, send, recv))
                    });
                }
                Some(Ok(won)) = calls.next() => break anyhow::Ok(won),
            }
        }
    };
    let (line, send, recv) = tokio::select! {
        r = timeout(TRY, answer) => r??,
        _ = keep_knocking => unreachable!("it never ends"),
    };
    door.set_server_config(None); // nobody else gets in
    found.send((recv, line.clone())).ok();
    say.send(Out::Direct(send)).await?;
    Ok((door, line))
}

async fn phone(
    ticket: Option<String>,
    next: Box<dyn FnOnce(&str) + Send>,
    say: mpsc::Sender<Out>,
    mut notes: mpsc::Receiver<String>,
    found: oneshot::Sender<Line>,
    stun: &[&str],
) -> Result<Found> {
    if let Some(ticket) = ticket {
        say.send(Out::Note(format!("ticket {ticket}"))).await?;
    }
    let offer = notes.recv().await.context("gone")?;
    let mut words = offer.split(' ');
    ensure!(words.next() == Some("pc"), "not an offer");
    let secret = words.next().context("no secret")?;
    let cert = CertificateDer::from(unhex(words.next().context("no certificate")?)?);
    let theirs = read_list(words.next().unwrap_or_default());
    next(secret);

    let (socket, places) = place(stun).await?;
    let client = client(cert)?;
    let door = endpoint(socket, None)?;
    say.send(Out::Note(format!("phone {}", list(&places))))
        .await?;
    let go = timeout(TRY, notes.recv()).await?;
    ensure!(go.as_deref() == Some(GO), "not opened");
    let mut calls: FuturesUnordered<_> = theirs
        .into_iter()
        .filter_map(|to| door.connect_with(client.clone(), to, NAME).ok())
        .collect();
    let first = async {
        while let Some(call) = calls.next().await {
            if let Ok(line) = call {
                return Ok(line);
            }
        }
        bail!("no way through")
    };
    let line = timeout(TRY, first).await??;
    let (mut send, mut recv) = line.open_bi().await?;
    send.write_all(secret.as_bytes()).await?;
    timeout(TRY, recv.read_exact(&mut [0])).await??;
    found.send((recv, line.clone())).ok();
    say.send(Out::Direct(send)).await?;
    Ok((door, line))
}

/* ---------------------------------------------------------------- QUIC */

const NAME: &str = "chernobyl";
const GO: &str = "go";

/// Client or server settings with TLS 1.3 on `ring`; both builders start the same way.
fn tls13<S: rustls::ConfigSide>(
    builder: impl FnOnce(
        Arc<rustls::crypto::CryptoProvider>,
    ) -> rustls::ConfigBuilder<S, rustls::WantsVersions>,
) -> Result<rustls::ConfigBuilder<S, rustls::WantsVerifier>> {
    Ok(builder(Arc::new(crate::ring())).with_protocol_versions(&[&rustls::version::TLS13])?)
}

fn server(key: &rcgen::CertifiedKey<rcgen::KeyPair>) -> Result<quinn::ServerConfig> {
    let tls = tls13(rustls::ServerConfig::builder_with_provider)?
        .with_no_client_auth()
        .with_single_cert(
            vec![key.cert.der().clone()],
            PrivatePkcs8KeyDer::from(key.signing_key.serialize_der()).into(),
        )?;
    let tls = quinn::crypto::rustls::QuicServerConfig::try_from(tls)?;
    let mut server = quinn::ServerConfig::with_crypto(Arc::new(tls));
    server.transport_config(transport());
    Ok(server)
}

/// Accepts this one certificate.
fn client(cert: CertificateDer<'static>) -> Result<quinn::ClientConfig> {
    let mut roots = rustls::RootCertStore::empty();
    roots.add(cert)?;
    let tls = tls13(rustls::ClientConfig::builder_with_provider)?
        .with_root_certificates(roots)
        .with_no_client_auth();
    let tls = quinn::crypto::rustls::QuicClientConfig::try_from(tls)?;
    let mut client = quinn::ClientConfig::new(Arc::new(tls));
    client.transport_config(transport());
    Ok(client)
}

fn transport() -> Arc<quinn::TransportConfig> {
    let mut t = quinn::TransportConfig::default();
    // the companion pings every 15 s anyway; routers forget a quiet UDP line after about 30 s
    t.keep_alive_interval(Some(Duration::from_secs(15)));
    t.max_idle_timeout(Some(
        Duration::from_secs(40).try_into().expect("a short time"),
    ));
    // the first tries are lost until the other side knocks: repeat them quickly
    t.initial_rtt(Duration::from_millis(100));
    Arc::new(t)
}

fn endpoint(socket: std::net::UdpSocket, server: Option<quinn::ServerConfig>) -> Result<Endpoint> {
    let runtime = Arc::new(quinn::TokioRuntime);
    Ok(Endpoint::new(Default::default(), server, socket, runtime)?)
}

/* ---------------------------------------------------------------- where am I */

/// A socket for the direct line and the addresses it may be reached at.
async fn place(stun: &[&str]) -> Result<(std::net::UdpSocket, Vec<SocketAddr>)> {
    let socket = bind()?;
    let port = socket.local_addr()?.port();
    let v6 = socket.local_addr()?.is_ipv6();
    let socket = UdpSocket::from_std(socket)?;
    let mut places = Vec::new();
    for server in stun {
        if let Ok(Ok(outside)) = timeout(Duration::from_secs(1), ask(&socket, server, v6)).await {
            places.push(outside);
            break;
        }
    }
    // the address the system would use for the internet; nothing is sent to these
    for (from, to) in [
        ("0.0.0.0:0", "1.1.1.1:53"),
        ("[::]:0", "[2606:4700:4700::1111]:53"),
    ] {
        let own = std::net::UdpSocket::bind(from).and_then(|s| s.connect(to).and(s.local_addr()));
        if let Ok(own) = own {
            places.push(SocketAddr::new(own.ip(), port));
        }
    }
    places.retain(|p| usable(*p) && (v6 || p.is_ipv4()));
    places.dedup();
    Ok((socket.into_std()?, places))
}

/// Empty packets to the other side, from the socket the line will use.
struct Knock {
    socket: socket2::Socket,
    v6: bool,
    to: Vec<SocketAddr>,
}

impl Knock {
    fn new(socket: &std::net::UdpSocket, to: Vec<SocketAddr>) -> Result<Self> {
        let v6 = socket.local_addr()?.is_ipv6();
        let to = to.into_iter().filter(|p| v6 || p.is_ipv4());
        Ok(Self {
            socket: socket.try_clone()?.into(),
            v6,
            to: to.map(|p| if v6 { mapped(p) } else { p }).collect(),
        })
    }

    fn all(&self) {
        for to in &self.to {
            self.socket.send_to(&[0], &(*to).into()).ok();
        }
    }

    /// Before QUIC uses the socket: the number of steps is a setting of the whole socket.
    fn near(&self) -> Result<()> {
        let far = self.socket.ttl_v4()?;
        self.socket.set_ttl_v4(KNOCK_STEPS)?;
        let far6 = if self.v6 {
            let far6 = self.socket.unicast_hops_v6()?;
            self.socket.set_unicast_hops_v6(KNOCK_STEPS)?;
            Some(far6)
        } else {
            None
        };
        self.all();
        self.all();
        self.socket.set_ttl_v4(far)?;
        if let Some(far6) = far6 {
            self.socket.set_unicast_hops_v6(far6)?;
        }
        Ok(())
    }
}

/// Both families in one socket where the device has IPv6.
fn bind() -> Result<std::net::UdpSocket> {
    use socket2::{Domain, Socket, Type};
    let both = || -> std::io::Result<std::net::UdpSocket> {
        let s = Socket::new(Domain::IPV6, Type::DGRAM, None)?;
        s.set_only_v6(false)?;
        s.bind(&SocketAddr::from((Ipv6Addr::UNSPECIFIED, 0)).into())?;
        Ok(s.into())
    };
    let s = both().or_else(|_| std::net::UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)))?;
    s.set_nonblocking(true)?;
    Ok(s)
}

/// Asks a STUN server (RFC 8489) for the address this socket has on the internet.
async fn ask(socket: &UdpSocket, server: &str, v6: bool) -> Result<SocketAddr> {
    let to = lookup_host(server)
        .await?
        .find(SocketAddr::is_ipv4)
        .context("no address")?;
    let to = if v6 { mapped(to) } else { to };
    let mut question = [0; 20];
    question[..8].copy_from_slice(&[0, 1, 0, 0, 0x21, 0x12, 0xa4, 0x42]);
    random(&mut question[8..])?;
    let mut buf = [0; 512];
    loop {
        socket.send_to(&question, to).await?;
        let wait = Duration::from_millis(300);
        // an error here is an earlier packet that found nobody, or silence: ask again
        while let Ok(Ok((n, from))) = timeout(wait, socket.recv_from(&mut buf)).await {
            if from == to {
                if let Some(me) = outside(&buf[..n], &question[8..]) {
                    return Ok(me);
                }
            }
        }
    }
}

/// The XOR-MAPPED-ADDRESS (IPv4) in the answer to `id`.
fn outside(answer: &[u8], id: &[u8]) -> Option<SocketAddr> {
    if answer.get(..2)? != [1, 1] || answer.get(8..20)? != id {
        return None;
    }
    let mut rest = answer.get(20..)?;
    while let [k0, k1, l0, l1, tail @ ..] = rest {
        let len = usize::from(u16::from_be_bytes([*l0, *l1]));
        let body = tail.get(..len)?;
        if [*k0, *k1] == [0, 0x20] && len == 8 && body[1] == 1 {
            let port = u16::from_be_bytes([body[2] ^ 0x21, body[3] ^ 0x12]);
            let ip = [
                body[4] ^ 0x21,
                body[5] ^ 0x12,
                body[6] ^ 0xa4,
                body[7] ^ 0x42,
            ];
            return Some((ip, port).into());
        }
        rest = tail.get(len.next_multiple_of(4)..)?;
    }
    None
}

/// Never this device itself or a whole network: whoever knows the onion address names these.
fn usable(p: SocketAddr) -> bool {
    p.port() != 0
        && match p.ip() {
            IpAddr::V4(ip) => {
                !(ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() || ip.is_broadcast())
            }
            IpAddr::V6(ip) => {
                ip.to_ipv4_mapped().is_none()
                    && !(ip.is_loopback() || ip.is_unspecified() || ip.is_multicast())
            }
        }
}

fn mapped(a: SocketAddr) -> SocketAddr {
    match a.ip() {
        IpAddr::V4(ip) => SocketAddr::new(ip.to_ipv6_mapped().into(), a.port()),
        IpAddr::V6(_) => a,
    }
}

fn list(places: &[SocketAddr]) -> String {
    let all: Vec<_> = places.iter().map(SocketAddr::to_string).collect();
    all.join(",")
}

fn read_list(text: &str) -> Vec<SocketAddr> {
    let all = text.split(',').filter_map(|p| p.parse().ok());
    all.filter(|p| usable(*p)).take(MAX_PLACES).collect()
}

fn random(into: &mut [u8]) -> Result<()> {
    crate::ring()
        .secure_random
        .fill(into)
        .map_err(|_| anyhow::anyhow!("no randomness"))
}

fn secret() -> Result<String> {
    let mut b = [0; 32];
    random(&mut b)?;
    Ok(hex(&b))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(s: &str) -> Result<Vec<u8>> {
    let pairs = s.as_bytes().chunks(2);
    pairs
        .map(|p| Ok(u8::from_str_radix(std::str::from_utf8(p)?, 16)?))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{io::duplex, net::TcpListener};

    /// (app end, companion end, running carriers) with a pipe in place of Tor.
    async fn pair(
        tickets: Tickets,
        ticket: Option<String>,
    ) -> (
        TcpStream,
        TcpStream,
        tokio::task::JoinHandle<Ended>,
        tokio::task::JoinHandle<Ended>,
        mpsc::UnboundedReceiver<String>,
    ) {
        let door = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let to = door.local_addr().unwrap();
        let app = TcpStream::connect(to).await.unwrap();
        let app_far = door.accept().await.unwrap().0;
        let companion = TcpStream::connect(to).await.unwrap();
        let companion_far = door.accept().await.unwrap().0;
        let (a, b) = duplex(64 * 1024);
        let (tell, told) = mpsc::unbounded_channel();
        let next = Box::new(move |t: &str| drop(tell.send(t.to_string())));
        let phone = tokio::spawn(carry(a, app_far, Side::Phone(ticket, next), &[]));
        let pc = tokio::spawn(carry(b, companion_far, Side::Pc(tickets), &[]));
        (app, companion, phone, pc, told)
    }

    async fn echo(from: &mut TcpStream, to: &mut TcpStream, what: &[u8]) {
        let mut got = vec![0; what.len()];
        let (sent, read) = tokio::join!(from.write_all(what), to.read_exact(&mut got));
        sent.unwrap();
        read.unwrap();
        assert!(got == what, "bytes lost or out of order");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn moves_to_the_direct_line_without_losing_a_byte() {
        let tickets = Tickets::default();
        tickets.lock().unwrap().push_front("known".into());
        let (mut app, mut companion, phone, pc, mut told) =
            pair(tickets.clone(), Some("known".into())).await;
        // traffic in both directions all through the switch
        let start = Instant::now();
        let mut n = 0u32;
        while start.elapsed() < Duration::from_secs(4) {
            let what: Vec<u8> = (0..40_000u32).map(|i| (i ^ n) as u8).collect();
            echo(&mut app, &mut companion, &what).await;
            echo(&mut companion, &mut app, &what).await;
            n += 1;
        }
        // the next connection's ticket is the secret of this one
        let next = told.recv().await.unwrap();
        assert!(tickets.lock().unwrap().contains(&next));
        // the last words before a close still arrive
        companion.write_all(b"bye").await.unwrap();
        drop(companion);
        let mut last = Vec::new();
        app.read_to_end(&mut last).await.unwrap();
        assert_eq!(last, b"bye");
        drop(app);
        for end in [phone.await.unwrap(), pc.await.unwrap()] {
            assert!(end.direct_for.is_some(), "never went direct");
            assert!(!end.broken);
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_side_that_vanishes_is_noticed_and_a_lost_tor_is_not() {
        let key = rcgen::generate_simple_self_signed([NAME.into()]).unwrap();
        let (a, socket) = (endpoint(bind().unwrap(), None).unwrap(), bind().unwrap());
        let to = SocketAddr::from(([127, 0, 0, 1], socket.local_addr().unwrap().port()));
        let cert = key.cert.der().clone();
        let b = endpoint(socket, Some(server(&key).unwrap())).unwrap();
        let call = a.connect_with(client(cert).unwrap(), to, NAME).unwrap();
        let (line, far) = tokio::join!(call, async { b.accept().await.unwrap().await });
        let (line, far) = (line.unwrap(), far.unwrap());
        let wait = Duration::from_secs(8);
        // Tor ends, the line answers: nothing is lost
        assert!(timeout(wait, lost(&mut tokio::io::empty(), &line))
            .await
            .is_err());
        // Tor ends and nobody answers on the line
        far.close(0u8.into(), b"");
        b.wait_idle().await;
        assert!(timeout(wait, lost(&mut tokio::io::empty(), &line))
            .await
            .is_ok());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_stranger_learns_nothing_about_the_pc() {
        let (mut app, mut companion, phone, pc, mut told) =
            pair(Tickets::default(), Some("guess".into())).await;
        echo(&mut app, &mut companion, b"over tor").await;
        sleep(Duration::from_secs(2)).await;
        assert!(told.try_recv().is_err(), "the PC answered a stranger");
        drop(app);
        drop(companion);
        for end in [phone.await.unwrap(), pc.await.unwrap()] {
            assert!(end.direct_for.is_none());
        }
    }

    #[test]
    fn reads_a_stun_answer() {
        let id = [7; 12];
        let mut a = vec![1, 1, 0, 20, 0x21, 0x12, 0xa4, 0x42];
        a.extend(id);
        a.extend([0x80, 0x22, 0, 3, b'a', b'b', b'c', 0]); // SOFTWARE, padded
        a.extend([0, 0x20, 0, 8, 0, 1, 0x21 ^ 0x12, 0x12 ^ 0x34]);
        a.extend([0x21 ^ 203, 0x12, 0xa4 ^ 113, 0x42 ^ 9]);
        assert_eq!(outside(&a, &id), Some("203.0.113.9:4660".parse().unwrap()));
        assert_eq!(outside(&a, &[8; 12]), None);
        for cut in 0..a.len() {
            assert_eq!(outside(&a[..cut], &id), None);
        }
    }

    #[test]
    fn only_places_another_device_can_have() {
        let list = "127.0.0.1:9,0.0.0.0:9,224.0.0.1:9,255.255.255.255:9,10.0.0.2:0,[::1]:9,[::ffff:127.0.0.1]:9,x,192.168.1.4:9,[2001:db8::1]:9";
        assert_eq!(
            super::list(&read_list(list)),
            "192.168.1.4:9,[2001:db8::1]:9"
        );
        let many = vec!["198.51.100.1:9"; 40].join(",");
        assert_eq!(read_list(&many).len(), MAX_PLACES);
        assert!(unhex("abc").is_ok() && unhex("zz").is_err() && unhex("é").is_err());
    }
}
