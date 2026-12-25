//! Minimal Windows FFI — system DLLs only (kernel32/psapi/ws2_32), no crates.
//! Console ctrl handling for graceful shutdown; process memory for health;
//! one winsock call std doesn't expose (listener backlog).

#![allow(non_snake_case)]

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};

pub static SHUTDOWN: AtomicBool = AtomicBool::new(false);

const CTRL_C_EVENT: u32 = 0;
const CTRL_BREAK_EVENT: u32 = 1;
const CTRL_CLOSE_EVENT: u32 = 2;
const CTRL_LOGOFF_EVENT: u32 = 5;
const CTRL_SHUTDOWN_EVENT: u32 = 6;

type HandlerRoutine = extern "system" fn(u32) -> i32;

unsafe extern "system" {
    fn SetConsoleCtrlHandler(handler: Option<HandlerRoutine>, add: i32) -> i32;
    fn GetCurrentProcess() -> usize;
    fn FreeConsole() -> i32;
    fn SetThreadExecutionState(flags: u32) -> u32;
}

/// When the process with this id started (Windows file time, 100 ns units);
/// `None` when no such process runs. The start time tells a reused id apart.
#[cfg(windows)]
pub fn process_started(pid: u32) -> Option<u64> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> usize;
        fn CloseHandle(handle: usize) -> i32;
        fn GetExitCodeProcess(process: usize, code: *mut u32) -> i32;
        fn GetProcessTimes(
            process: usize,
            created: *mut u64,
            exited: *mut u64,
            kernel: *mut u64,
            user: *mut u64,
        ) -> i32;
    }
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const STILL_ACTIVE: u32 = 259;
    let (mut code, mut t) = (0u32, [0u64; 4]);
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h == 0 {
            return None;
        }
        let [created, exited, kernel, user] = &mut t;
        let ok = GetExitCodeProcess(h, &mut code) != 0
            && code == STILL_ACTIVE
            && GetProcessTimes(h, created, exited, kernel, user) != 0;
        CloseHandle(h);
        ok.then_some(t[0])
    }
}

/// Runs a program in a console window of its own and waits for it. Closing
/// that window ends the program there, not the caller.
#[cfg(windows)]
pub fn in_own_window(cmd: &mut std::process::Command) -> std::io::Result<std::process::ExitStatus> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetStdHandle(n: u32, handle: usize) -> i32;
    }
    const CREATE_NEW_CONSOLE: u32 = 0x10;
    // stdin, stdout, stderr
    const STD: [u32; 3] = [-10i32 as u32, -11i32 as u32, -12i32 as u32];
    std::os::windows::process::CommandExt::creation_flags(cmd, CREATE_NEW_CONSOLE);
    // a child is handed the caller's pipes or console unless there are none;
    // without them it reads and writes in its new window
    // SAFETY: only this process's own three slots change, and they come back.
    let ours = STD.map(|n| unsafe { GetStdHandle(n) });
    for n in STD {
        unsafe { SetStdHandle(n, 0) };
    }
    let done = cmd.status();
    for (n, handle) in STD.into_iter().zip(ours) {
        unsafe { SetStdHandle(n, handle) };
    }
    done
}

#[cfg(not(windows))]
pub fn in_own_window(cmd: &mut std::process::Command) -> std::io::Result<std::process::ExitStatus> {
    cmd.status()
}

/// How many running programs have a file name that starts with `prefix`
/// (lower case).
#[cfg(windows)]
pub fn programs_named(prefix: &str) -> Result<usize, String> {
    #[repr(C)]
    struct Entry {
        size: u32,
        usage: u32,
        pid: u32,
        heap: usize,
        module: u32,
        threads: u32,
        parent: u32,
        priority: i32,
        flags: u32,
        file: [u16; 260],
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> isize;
        fn Process32FirstW(snapshot: isize, entry: *mut Entry) -> i32;
        fn Process32NextW(snapshot: isize, entry: *mut Entry) -> i32;
        fn CloseHandle(handle: usize) -> i32;
    }
    const PROCESSES: u32 = 2;
    // SAFETY: `Entry` is plain numbers, so all zeros is a valid one; its size
    // is set before the first call and the handle is closed once.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(PROCESSES, 0);
        if snapshot == -1 {
            let e = std::io::Error::last_os_error();
            return Err(format!("Windows did not list the running programs: {e}"));
        }
        let mut entry: Entry = std::mem::zeroed();
        entry.size = std::mem::size_of::<Entry>() as u32;
        let mut n = 0;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            let end = entry.file.iter().position(|&c| c == 0).unwrap_or(260);
            let name = String::from_utf16_lossy(&entry.file[..end]).to_lowercase();
            n += usize::from(name.starts_with(prefix));
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot as usize);
        Ok(n)
    }
}

/// Detach this process from its console window (Phase 8 windowless host). The
/// HKCU Run autostart used to flash a console window at login; calling this
/// after boot closes that window while the daemon keeps serving on its sockets.
/// Diagnostics remain reachable via the loopback `/health` + `/metrics` routes,
/// so detaching the console costs no observability. No-op if already detached.
pub fn detach_console() {
    unsafe {
        FreeConsole();
    }
}

/// Asks Windows not to put the PC to sleep on its idle timer (`--keep-awake`):
/// a sleeping PC cannot be reached from the phone. The display still turns off,
/// and closing the lid or choosing Sleep still sleeps. Windows ties the request
/// to the calling thread, so call it from the one that lives as long as the
/// process; it ends with that thread and changes no power setting.
pub fn keep_awake() -> bool {
    const ES_CONTINUOUS: u32 = 0x8000_0000;
    const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
    unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) != 0 }
}

#[link(name = "psapi")]
unsafe extern "system" {
    fn GetProcessMemoryInfo(
        process: usize,
        counters: *mut PROCESS_MEMORY_COUNTERS,
        size: u32,
    ) -> i32;
}

#[link(name = "ws2_32")]
unsafe extern "system" {
    fn WSAStartup(ver: u16, data: *mut u8) -> i32;
    fn WSAGetLastError() -> i32;
    fn WSASocketW(af: i32, ty: i32, proto: i32, info: *const c_void, group: u32, flags: u32)
    -> u64;
    fn bind(s: u64, addr: *const u8, len: i32) -> i32;
    fn listen(s: u64, backlog: i32) -> i32;
    fn setsockopt(s: u64, level: i32, name: i32, val: *const u8, len: i32) -> i32;
    fn closesocket(s: u64) -> i32;
}

const AF_INET: i32 = 2;
const SOCK_STREAM: i32 = 1;
const IPPROTO_TCP: i32 = 6;
const INVALID_SOCKET: u64 = u64::MAX;
const SOMAXCONN: i32 = 0x7fffffff;
const SOL_SOCKET: i32 = 0xffff;
/// `!SO_REUSEADDR`: no other socket may bind this address:port, not even one
/// that sets SO_REUSEADDR (otherwise any local process could bind the same
/// port and take the connections meant for the companion).
const SO_EXCLUSIVEADDRUSE: i32 = !0x0004;
/// What std's own sockets use: overlapped, and never inherited by a child.
const WSA_FLAG_OVERLAPPED: u32 = 0x01;
const WSA_FLAG_NO_HANDLE_INHERIT: u32 = 0x80;

/// `bind` + `listen(SOMAXCONN)` with a real backlog. std's TcpListener::bind
/// exposes no backlog knob and effectively queues only ~128 handshakes: the
/// burst test measured 19 refused connects out of 200 simultaneous. A
/// reconnect storm (app + relay flaps) is exactly that shape. The socket is
/// built raw and adopted via `from_raw_socket`, so accept/shutdown behavior
/// downstream is unchanged. IPv4 only — callers fall back to std bind.
pub fn bind_listener_backlog(ipv4: &str, port: u16) -> Result<std::net::TcpListener, String> {
    // winsock init is process-wide and refcounted; any std net use does this
    // too, a second WSAStartup is harmless
    let mut wsa = [0u8; 512];
    unsafe {
        if WSAStartup(0x0202, wsa.as_mut_ptr()) != 0 {
            return Err("WSAStartup failed".into());
        }
    }
    let octets = ipv4
        .parse::<std::net::Ipv4Addr>()
        .map_err(|_| format!("backlog listener needs an IPv4 bind address, got '{ipv4}'"))?
        .octets();
    unsafe {
        // not `socket()`: its handle is inheritable, and so is every socket
        // accept() returns from it, so each child the companion spawns (git,
        // claude.exe, codex) held a copy of every live connection, which kept
        // closed connections open or reset them when the child exited
        let s = WSASocketW(
            AF_INET,
            SOCK_STREAM,
            IPPROTO_TCP,
            std::ptr::null(),
            0,
            WSA_FLAG_OVERLAPPED | WSA_FLAG_NO_HANDLE_INHERIT,
        );
        if s == INVALID_SOCKET {
            return Err(format!("WSASocketW() failed: {}", WSAGetLastError()));
        }
        // security pass 2026-11-15 (N3): before bind, and a failure is a
        // failed bind (the caller must not fall back to an unprotected one)
        let on = 1u32.to_le_bytes();
        if setsockopt(s, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, on.as_ptr(), 4) != 0 {
            let e = WSAGetLastError();
            closesocket(s);
            return Err(format!("setsockopt(SO_EXCLUSIVEADDRUSE) failed: {e}"));
        }
        let mut addr = [0u8; 16]; // sockaddr_in: family(le), port(be), addr, zero[8]
        addr[0..2].copy_from_slice(&(AF_INET as u16).to_le_bytes());
        addr[2..4].copy_from_slice(&port.to_be_bytes());
        addr[4..8].copy_from_slice(&octets);
        if bind(s, addr.as_ptr(), addr.len() as i32) != 0 {
            let e = WSAGetLastError();
            closesocket(s);
            return Err(format!("bind() failed: {e}"));
        }
        if listen(s, SOMAXCONN) != 0 {
            let e = WSAGetLastError();
            closesocket(s);
            return Err(format!("listen() failed: {e}"));
        }
        use std::os::windows::io::FromRawSocket;
        Ok(std::net::TcpListener::from_raw_socket(
            s as std::os::windows::io::RawSocket,
        ))
    }
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn SetHandleInformation(handle: usize, mask: u32, flags: u32) -> i32;
    fn GetHandleInformation(handle: usize, flags: *mut u32) -> i32;
}

const HANDLE_FLAG_INHERIT: u32 = 0x01;

/// Clears the inherit flag, so a child process (git, claude.exe, codex) never
/// holds a copy of the socket: std's Windows `try_clone` returns an
/// inheritable handle (measured), and an inherited copy keeps a connection
/// the companion closed open until that child exits, then resets it.
pub fn no_inherit(s: &impl std::os::windows::io::AsRawSocket) -> std::io::Result<()> {
    if unsafe { SetHandleInformation(s.as_raw_socket() as usize, HANDLE_FLAG_INHERIT, 0) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

/// `TcpStream::try_clone` without the inheritable handle ([`no_inherit`]).
pub fn clone_stream(s: &std::net::TcpStream) -> std::io::Result<std::net::TcpStream> {
    let c = s.try_clone()?;
    no_inherit(&c)?;
    Ok(c)
}

/// `TcpListener::try_clone` without the inheritable handle ([`no_inherit`]).
pub fn clone_listener(l: &std::net::TcpListener) -> std::io::Result<std::net::TcpListener> {
    let c = l.try_clone()?;
    no_inherit(&c)?;
    Ok(c)
}

/// True when a child process would inherit this socket (tests).
pub fn inheritable(s: &impl std::os::windows::io::AsRawSocket) -> bool {
    let mut flags = 0u32;
    let read = unsafe { GetHandleInformation(s.as_raw_socket() as usize, &mut flags) } != 0;
    read && flags & HANDLE_FLAG_INHERIT != 0
}

#[repr(C)]
#[derive(Default)]
struct PROCESS_MEMORY_COUNTERS {
    cb: u32,
    PageFaultCount: u32,
    PeakWorkingSetSize: usize,
    WorkingSetSize: usize,
    QuotaPeakPagedPoolUsage: usize,
    QuotaPagedPoolUsage: usize,
    QuotaPeakNonPagedPoolUsage: usize,
    QuotaNonPagedPoolUsage: usize,
    PagefileUsage: usize,
    PeakPagefileUsage: usize,
}

extern "system" fn on_ctrl_event(kind: u32) -> i32 {
    if matches!(
        kind,
        CTRL_C_EVENT
            | CTRL_BREAK_EVENT
            | CTRL_CLOSE_EVENT
            | CTRL_LOGOFF_EVENT
            | CTRL_SHUTDOWN_EVENT
    ) {
        SHUTDOWN.store(true, Ordering::SeqCst);
        1 // handled: give us time to flush and exit cleanly
    } else {
        0
    }
}

/// Registers the console ctrl handler. Idempotent.
pub fn install_shutdown_handler() {
    unsafe {
        SetConsoleCtrlHandler(Some(on_ctrl_event), 1);
    }
}

pub fn shutdown_requested() -> bool {
    SHUTDOWN.load(Ordering::SeqCst)
}

// --- Console input mode (Phase 8 terminal TUI) ---
// A keybind TUI needs one keystroke per read (no line buffering, no echo), and
// arrow keys as VT escape sequences. These helpers flip the console input mode
// and restore it on drop so the shell prompt is never left in raw mode.

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetStdHandle(n: u32) -> usize;
    fn GetConsoleMode(handle: usize, mode: *mut u32) -> i32;
    fn SetConsoleMode(handle: usize, mode: u32) -> i32;
}

const STD_INPUT_HANDLE: u32 = 0xFFFFFFF6; // (DWORD)-10
const INVALID_HANDLE_VALUE: usize = usize::MAX; // (HANDLE)-1
const ENABLE_LINE_INPUT: u32 = 0x0002;
const ENABLE_ECHO_INPUT: u32 = 0x0004;
const ENABLE_VIRTUAL_TERMINAL_INPUT: u32 = 0x0200;
const STD_OUTPUT_HANDLE: u32 = 0xFFFFFFF5; // (DWORD)-11
const ENABLE_PROCESSED_OUTPUT: u32 = 0x0001;
const ENABLE_VIRTUAL_TERMINAL_PROCESSING: u32 = 0x0004;

/// Makes the console draw ANSI escapes (the pairing QR, the TUI) instead of
/// printing them as text. A plain Windows PowerShell or cmd window starts with
/// this off. Does nothing when stdout is not a console.
pub fn enable_ansi_output() {
    unsafe {
        let handle = GetStdHandle(STD_OUTPUT_HANDLE);
        let mut mode = 0u32;
        if handle != 0 && handle != INVALID_HANDLE_VALUE && GetConsoleMode(handle, &mut mode) != 0 {
            SetConsoleMode(
                handle,
                mode | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING,
            );
        }
    }
}

/// Restores the saved console input mode when dropped.
pub struct ConsoleInputMode {
    handle: usize,
    saved: u32,
}

impl Drop for ConsoleInputMode {
    fn drop(&mut self) {
        unsafe {
            SetConsoleMode(self.handle, self.saved);
        }
    }
}

/// Puts the console input into raw, VT-translated mode so a TUI reads one
/// keystroke per read and arrow keys arrive as `\x1b[A`…`\x1b[D`. Returns a
/// guard that restores the previous mode on drop. Fails (without changing
/// anything) when stdin is not a console — e.g. piped/redirected — so callers
/// can fall back to line input instead of hanging.
pub fn enable_raw_console_input() -> Result<ConsoleInputMode, String> {
    unsafe {
        let handle = GetStdHandle(STD_INPUT_HANDLE);
        if handle == 0 || handle == INVALID_HANDLE_VALUE {
            return Err("stdin is not a console".into());
        }
        let mut saved = 0u32;
        if GetConsoleMode(handle, &mut saved) == 0 {
            return Err(format!(
                "GetConsoleMode failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        let raw =
            (saved & !(ENABLE_LINE_INPUT | ENABLE_ECHO_INPUT)) | ENABLE_VIRTUAL_TERMINAL_INPUT;
        if SetConsoleMode(handle, raw) == 0 {
            return Err(format!(
                "SetConsoleMode failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(ConsoleInputMode { handle, saved })
    }
}

/// Resident set size in bytes (working set).
pub fn rss_bytes() -> u64 {
    unsafe {
        let mut counters = PROCESS_MEMORY_COUNTERS {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        if GetProcessMemoryInfo(
            GetCurrentProcess(),
            &mut counters,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        ) != 0
        {
            counters.WorkingSetSize as u64
        } else {
            0
        }
    }
}

#[link(name = "bcrypt")]
unsafe extern "system" {
    fn BCryptGenRandom(alg: *mut u8, buf: *mut u8, len: u32, flags: u32) -> i32;
}
const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;

/// Cryptographically secure random bytes via the OS CSPRNG (BCryptGenRandom,
/// system-preferred RNG). Fails closed on error — never returns predictable
/// bytes. Used for PSKs, nonces, and pairing challenges (ADR-011).
pub fn csprng_fill(buf: &mut [u8]) -> Result<(), String> {
    if buf.is_empty() {
        return Ok(());
    }
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            buf.as_mut_ptr(),
            buf.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status == 0 {
        Ok(())
    } else {
        Err(format!("BCryptGenRandom failed: NTSTATUS {status:#x}"))
    }
}

/// Convenience: exactly `n` random bytes.
pub fn csprng_bytes(n: usize) -> Result<Vec<u8>, String> {
    let mut b = vec![0u8; n];
    csprng_fill(&mut b)?;
    Ok(b)
}

// --- DPAPI (at-rest hardening for stored PSKs, ADR-011) ---
// CryptProtectData/CryptUnprotectData bind secrets to the current Windows user
// so a stolen journal file cannot be replayed on another account/machine.

#[repr(C)]
struct DataBlob {
    cb_data: u32,
    pb_data: *mut u8,
}

const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

#[link(name = "crypt32")]
unsafe extern "system" {
    fn CryptProtectData(
        data_in: *const DataBlob,
        descr: *const u16,
        entropy: *const DataBlob,
        reserved: *mut c_void,
        prompt: *mut c_void,
        flags: u32,
        data_out: *mut DataBlob,
    ) -> i32;
    fn CryptUnprotectData(
        data_in: *const DataBlob,
        descr: *mut *mut u16,
        entropy: *const DataBlob,
        reserved: *mut c_void,
        prompt: *mut c_void,
        flags: u32,
        data_out: *mut DataBlob,
    ) -> i32;
}

unsafe extern "system" {
    fn LocalFree(mem: *mut c_void) -> *mut c_void;
}

fn last_win_err() -> String {
    std::io::Error::last_os_error().to_string()
}

/// Encrypt `plaintext` to a blob only decryptable by the current user on this
/// machine. No UI prompt (headless daemon). Used to protect PSKs at rest.
pub fn dpapi_protect(plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let in_blob = DataBlob {
        cb_data: plaintext.len() as u32,
        pb_data: plaintext.as_ptr() as *mut u8,
    };
    let mut out = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
    };
    if ok == 0 {
        return Err(format!("CryptProtectData failed: {}", last_win_err()));
    }
    let res = unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) }.to_vec();
    unsafe { LocalFree(out.pb_data as *mut c_void) };
    Ok(res)
}

/// Decrypt a blob produced by [`dpapi_protect`]. Fails closed if the blob was
/// written by another user/machine or was tampered with.
pub fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {
    let in_blob = DataBlob {
        cb_data: cipher.len() as u32,
        pb_data: cipher.as_ptr() as *mut u8,
    };
    let mut out = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let mut descr: *mut u16 = std::ptr::null_mut();
    let ok = unsafe {
        CryptUnprotectData(
            &in_blob,
            &mut descr,
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        )
    };
    if ok == 0 {
        return Err(format!("CryptUnprotectData failed: {}", last_win_err()));
    }
    let res = unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) }.to_vec();
    unsafe { LocalFree(out.pb_data as *mut c_void) };
    if !descr.is_null() {
        unsafe { LocalFree(descr as *mut c_void) };
    }
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backlog_listener_binds_ephemeral_port_and_refuses_non_ipv4() {
        let l = bind_listener_backlog("127.0.0.1", 0).unwrap();
        assert!(l.local_addr().unwrap().port() > 0);
        // IPv6 is the std-bind fallback path, not an error state for the server
        assert!(bind_listener_backlog("::1", 0).is_err());
    }

    /// Security pass 2026-11-15 (N3): a second socket that sets SO_REUSEADDR
    /// (what a hijacking local process does) cannot bind the companion's port.
    #[test]
    fn listener_port_cannot_be_hijacked_with_so_reuseaddr() {
        let l = bind_listener_backlog("127.0.0.1", 0).unwrap();
        let port = l.local_addr().unwrap().port();
        let mut wsa = [0u8; 512];
        unsafe {
            WSAStartup(0x0202, wsa.as_mut_ptr());
            let s = WSASocketW(
                AF_INET,
                SOCK_STREAM,
                IPPROTO_TCP,
                std::ptr::null(),
                0,
                WSA_FLAG_OVERLAPPED,
            );
            assert_ne!(s, INVALID_SOCKET);
            let on = 1u32.to_le_bytes();
            assert_eq!(setsockopt(s, SOL_SOCKET, 0x0004, on.as_ptr(), 4), 0);
            let mut addr = [0u8; 16];
            addr[0..2].copy_from_slice(&(AF_INET as u16).to_le_bytes());
            addr[2..4].copy_from_slice(&port.to_be_bytes());
            addr[4..8].copy_from_slice(&[127, 0, 0, 1]);
            let rc = bind(s, addr.as_ptr(), addr.len() as i32);
            closesocket(s);
            assert_ne!(rc, 0, "a SO_REUSEADDR bind must not share the port");
        }
        drop(l);
    }

    #[test]
    fn csprng_fills_and_is_nondeterministic() {
        let a = csprng_bytes(32).unwrap();
        let b = csprng_bytes(32).unwrap();
        assert_eq!(a.len(), 32);
        // two independent 32-byte draws colliding would mean a broken RNG
        assert_ne!(a, b, "CSPRNG returned identical blocks");
        // not all-zero (a real RNG essentially never returns an all-zero block)
        assert!(a.iter().any(|&x| x != 0));
        // empty request is a no-op, not an error
        assert!(csprng_fill(&mut []).is_ok());
    }

    /// Children spawned while connections are open (git, claude.exe, codex)
    /// must not inherit them: the backlog listener, what it accepts, and
    /// every clone the server takes.
    #[test]
    fn server_sockets_are_never_inherited_by_children() {
        let l = bind_listener_backlog("127.0.0.1", 0).unwrap();
        let addr = l.local_addr().unwrap();
        let _client = std::net::TcpStream::connect(addr).unwrap();
        let (accepted, _) = l.accept().unwrap();
        assert!(!inheritable(&l), "listener");
        assert!(!inheritable(&accepted), "accepted socket");
        assert!(
            inheritable(&accepted.try_clone().unwrap()),
            "std's clone is inheritable"
        );
        assert!(
            !inheritable(&clone_stream(&accepted).unwrap()),
            "clone_stream"
        );
        assert!(!inheritable(&clone_listener(&l).unwrap()), "clone_listener");
    }

    #[test]
    fn dpapi_round_trip_protects_and_restores() {
        let secret = b"the quick brown fox PSK 0123456789";
        let cipher = dpapi_protect(secret).unwrap();
        // ciphertext must differ from plaintext (actually encrypted)
        assert_ne!(cipher.as_slice(), secret.as_slice());
        // ...and round-trips back to the exact original
        assert_eq!(dpapi_unprotect(&cipher).unwrap(), secret);
        // tampered ciphertext must fail closed (no silent wrong plaintext)
        let mut bad = cipher.clone();
        let n = bad.len();
        bad[n - 1] ^= 0xff;
        assert!(dpapi_unprotect(&bad).is_err());
    }
}
