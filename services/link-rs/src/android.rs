//! What the phone app calls (Kotlin `external fun open(dir, address, network): Int`).
use crate::Guest;
use jni::{
    objects::{JObject, JString},
    sys::{jint, jlong},
    JNIEnv,
};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicI64, Ordering},
        Arc, OnceLock,
    },
};
use tokio::runtime::Runtime;

/// The local port that leads to `address`. `network` names the network the phone is on (Android's
/// handle for it, 0 for none): when it differs from last time, the old connections end and a new
/// client starts. Without a network nothing is dialled: the client would give up on good relays for
/// minutes. The first call for a network already looks for the way.
#[no_mangle]
pub extern "system" fn Java_expo_modules_link_LinkModule_open<'l>(
    mut env: JNIEnv<'l>,
    _this: JObject<'l>,
    dir: JString<'l>,
    address: JString<'l>,
    network: jlong,
) -> jint {
    static STATE: OnceLock<(Runtime, Arc<Guest>)> = OnceLock::new();
    static NETWORK: AtomicI64 = AtomicI64::new(0);
    #[cfg(feature = "log")]
    logging::start();
    let got = (|| -> anyhow::Result<u16> {
        let dir: String = env.get_string(&dir)?.into();
        let address: String = env.get_string(&address)?.into();
        let (rt, guest) =
            STATE.get_or_init(|| (Runtime::new().expect("tokio"), Guest::new(Path::new(&dir))));
        rt.block_on(async {
            let moved = NETWORK.swap(network, Ordering::SeqCst) != network;
            if moved {
                guest.moved().await;
            }
            anyhow::ensure!(network != 0, "no network");
            let port = guest.open(&address).await?;
            if moved {
                guest.prepare(address);
            }
            Ok(port)
        })
    })();
    match got {
        Ok(port) => port.into(),
        Err(e) => {
            env.throw_new("java/io/IOException", format!("{e:#}")).ok();
            0
        }
    }
}

#[cfg(feature = "log")]
mod logging {
    use std::{
        ffi::{c_char, c_int, CString},
        io,
        sync::Once,
    };
    #[link(name = "log")]
    extern "C" {
        fn __android_log_write(prio: c_int, tag: *const c_char, text: *const c_char) -> c_int;
    }
    struct Line;
    impl io::Write for Line {
        fn write(&mut self, b: &[u8]) -> io::Result<usize> {
            if let Ok(s) = CString::new(b) {
                // SAFETY: both strings are NUL-terminated and outlive the call
                unsafe { __android_log_write(4, c"chblink".as_ptr(), s.as_ptr()) };
            }
            Ok(b.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    pub fn start() {
        static ONCE: Once = Once::new();
        ONCE.call_once(|| {
            tracing_subscriber::fmt().with_ansi(false).without_time().with_env_filter("info,tor_dirmgr=debug,tor_circmgr=info,tor_guardmgr=debug,tor_hsclient=debug,tor_chanmgr=debug").with_writer(|| Line).init();
        });
    }
}
