//! ADR-034: several Antigravity sign-ins on one computer, one of them in use.
//!
//! On Windows `agy` keeps its sign-in in the Credential Manager, as
//! `gemini:antigravity`. The saved ones are entries of our own beside it,
//! which Windows encrypts for this user and lists under its own settings.
//! There is no file and no index here. A phone sees names and which one is in
//! use, never a token, and nothing about them is journaled or logged.
//!
//! `agy` may also keep the same bytes in a file under `~/.gemini`. Where that
//! file exists it is changed along with the entry, so the two never disagree.
//!
//! The way of switching follows agy-cli-manager by zcop (MIT): keep what is
//! there, write the other, read it back, and restore on any fault.

use crate::json::{self, Json};
use std::ffi::c_void;
use std::path::PathBuf;

const LIVE: &str = "gemini:antigravity";
const SAVED: &str = "CHERNOBYL:antigravity:";
const FILE: &str = ".gemini/antigravity-cli/antigravity-oauth-token";
const NAME_MAX: usize = 60;
const SAVED_MAX: usize = 20;

#[derive(Debug, Clone, PartialEq)]
pub struct SignIn {
    pub id: String,
    pub name: String,
    pub active: bool,
}

/// The entry `agy` uses and the prefix of ours; tests use names of their own.
pub struct SignIns {
    live: String,
    saved: String,
    /// `agy`'s own copy of what `live` holds, where it keeps one.
    file: Option<PathBuf>,
}

impl Default for SignIns {
    fn default() -> Self {
        // a debug build under test keeps away from the real sign-in
        #[cfg(debug_assertions)]
        if let Ok(at) = std::env::var("CHERNOBYL_TEST_SIGN_INS") {
            return SignIns {
                live: format!("{at}:live"),
                saved: format!("{at}:saved:"),
                file: None,
            };
        }
        SignIns {
            live: LIVE.into(),
            saved: SAVED.into(),
            file: std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(FILE)),
        }
    }
}

/// Which account a sign-in belongs to: the part that stays when `agy` renews it.
fn account_of(blob: &[u8]) -> Option<String> {
    let v = json::parse(std::str::from_utf8(blob).ok()?).ok()?;
    let token = json::get(&v, "token")?;
    json::get_str(token, "access_token")?;
    json::get_str(token, "refresh_token").map(str::to_string)
}

pub fn clean_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > NAME_MAX || name.chars().any(char::is_control) {
        return Err(format!("the name must be 1 to {NAME_MAX} characters"));
    }
    Ok(name.to_string())
}

impl SignIns {
    fn entries(&self) -> Result<Vec<(String, Cred)>, String> {
        let mut out: Vec<_> = list(&self.saved)?
            .into_iter()
            .filter_map(|(target, c)| Some((target.strip_prefix(&self.saved)?.to_string(), c)))
            .collect();
        out.sort_by_key(|(_, c)| c.user.to_lowercase());
        Ok(out)
    }

    fn in_file(&self) -> Option<Cred> {
        let blob = std::fs::read(self.file.as_ref()?).ok()?;
        let user = "antigravity".into();
        (!blob.is_empty()).then_some(Cred { user, blob })
    }

    /// What `agy` is signed in with now.
    fn live(&self) -> Result<Option<Cred>, String> {
        Ok(read(&self.live)?.or_else(|| self.in_file()))
    }

    /// `None` takes the sign-in out. The file is only ever changed, never made.
    fn set_live(&self, to: Option<&Cred>) -> Result<(), String> {
        match to {
            Some(c) => write(&self.live, c)?,
            None => delete(&self.live)?,
        }
        let Some(file) = self.file.as_ref().filter(|f| f.exists()) else {
            return Ok(());
        };
        match to {
            Some(c) => std::fs::write(file, &c.blob),
            None => std::fs::remove_file(file),
        }
        .map_err(|e| format!("Antigravity's sign-in file could not be changed: {e}"))
    }

    /// Saves whatever is about to be replaced, and says which one was in use.
    fn keep_present(&self) -> Result<Option<(String, Cred)>, String> {
        let Some(live) = self.live()? else {
            return Ok(None);
        };
        let id = self.keep(&live, None)?;
        if let Some(f) = self
            .in_file()
            .filter(|f| account_of(&f.blob) != account_of(&live.blob))
        {
            self.keep(&f, None)?;
        }
        Ok(Some((id, live)))
    }

    pub fn list(&self) -> Result<Vec<SignIn>, String> {
        let now = self.live()?.and_then(|c| account_of(&c.blob));
        Ok(self
            .entries()?
            .into_iter()
            .map(|(id, c)| SignIn {
                active: now.is_some() && account_of(&c.blob) == now,
                name: c.user,
                id,
            })
            .collect())
    }

    /// Saves the sign-in `agy` uses now. The same account again gets the new
    /// name and its newest token instead of a second entry.
    pub fn save(&self, name: &str) -> Result<String, String> {
        let name = clean_name(name)?;
        let live = self
            .live()?
            .ok_or("Antigravity is not signed in on this computer")?;
        self.keep(&live, Some(&name))
    }

    /// `name` None: a known account keeps its name, an unknown one gets one,
    /// because a switch must never lose a sign-in.
    fn keep(&self, live: &Cred, name: Option<&str>) -> Result<String, String> {
        let account = account_of(&live.blob).ok_or("this Antigravity sign-in has another form")?;
        let entries = self.entries()?;
        let known = entries
            .iter()
            .find(|(_, c)| account_of(&c.blob).as_ref() == Some(&account));
        if known.is_none() && entries.len() >= SAVED_MAX {
            return Err(format!("{SAVED_MAX} sign-ins are saved: remove one first"));
        }
        let id = match known {
            Some((id, _)) => id.clone(),
            None => new_id()?,
        };
        let user = name
            .map(str::to_string)
            .or_else(|| known.map(|(_, c)| c.user.clone()))
            .unwrap_or_else(|| "Earlier sign-in".into());
        write(
            &format!("{}{id}", self.saved),
            &Cred {
                user,
                blob: live.blob.clone(),
            },
        )?;
        Ok(id)
    }

    /// Makes a saved sign-in the one `agy` uses. The caller has made sure that
    /// no `agy` runs, because one would write its own sign-in back.
    pub fn switch(&self, id: &str) -> Result<String, String> {
        let next = self
            .entries()?
            .into_iter()
            .find(|(i, _)| i == id)
            .ok_or("This account is not saved any more")?
            .1;
        let before = self.keep_present()?.map(|(_, c)| c);
        if before.as_ref().map(|b| account_of(&b.blob)) == Some(account_of(&next.blob)) {
            return Ok(next.user);
        }
        let live = Cred {
            user: before
                .as_ref()
                .map_or("antigravity".into(), |b| b.user.clone()),
            blob: next.blob,
        };
        let done = self
            .set_live(Some(&live))
            .and_then(|()| match read(&self.live)? {
                Some(c) if c.blob == live.blob => Ok(()),
                _ => Err("Windows did not keep the sign-in".into()),
            });
        if let Err(e) = done {
            self.set_live(before.as_ref())?;
            return Err(e);
        }
        Ok(next.user)
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        if !self.entries()?.iter().any(|(i, _)| i == id) {
            return Err("This account is not saved any more".into());
        }
        delete(&format!("{}{id}", self.saved))
    }

    /// The app leaves this computer: none of ours stay. `agy` keeps its own.
    pub fn clear(&self) -> Result<(), String> {
        for (id, _) in self.entries()? {
            delete(&format!("{}{id}", self.saved))?;
        }
        Ok(())
    }

    /// Another account: `login` runs with nobody signed in, and what it leaves
    /// is saved as `name`. When it leaves nothing the earlier one comes back.
    pub fn add(
        &self,
        name: &str,
        login: impl FnOnce() -> Result<(), String>,
    ) -> Result<String, String> {
        let name = clean_name(name)?;
        let before = self.make_room()?;
        let e = match login().and_then(|()| self.save(&name)) {
            Ok(id) => return Ok(id),
            Err(e) => e,
        };
        let Some(id) = before else { return Err(e) };
        let back = self.switch(&id)?;
        Err(format!("{e}. {back} is in use again"))
    }

    /// Saves what is there and takes it out; the id it is saved under.
    fn make_room(&self) -> Result<Option<String>, String> {
        let Some((id, live)) = self.keep_present()? else {
            return Ok(None);
        };
        if let Err(e) = self.set_live(None) {
            self.set_live(Some(&live))?;
            return Err(e);
        }
        Ok(Some(id))
    }
}

/// Ok when no `agy` runs: one that does would write its own sign-in back.
/// One that is just closing gets a few seconds.
pub fn nothing_running() -> Result<(), String> {
    // the made-up sign-ins of a test belong to no program
    #[cfg(debug_assertions)]
    if std::env::var_os("CHERNOBYL_TEST_SIGN_INS").is_some() {
        return Ok(());
    }
    #[cfg(windows)]
    for _ in 0..50 {
        if crate::ffi::programs_named("agy")? == 0 {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    Err("Antigravity is open on the computer: close it there first".into())
}

fn new_id() -> Result<String, String> {
    let b = crate::ffi::csprng_bytes(8)?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

pub fn to_json(list: &[SignIn]) -> Json {
    Json::Arr(
        list.iter()
            .map(|s| {
                json::obj(vec![
                    ("id", json::s(&s.id)),
                    ("name", json::s(&s.name)),
                    ("active", Json::Bool(s.active)),
                ])
            })
            .collect(),
    )
}

/// One generic credential: the user name field and the secret bytes.
#[derive(Clone, PartialEq)]
struct Cred {
    user: String,
    blob: Vec<u8>,
}

#[cfg(not(windows))]
mod store {
    use super::Cred;
    const ONLY: &str = "saved sign-ins need Windows";
    pub fn read(_: &str) -> Result<Option<Cred>, String> {
        Err(ONLY.into())
    }
    pub fn write(_: &str, _: &Cred) -> Result<(), String> {
        Err(ONLY.into())
    }
    pub fn delete(_: &str) -> Result<(), String> {
        Err(ONLY.into())
    }
    pub fn list(_: &str) -> Result<Vec<(String, Cred)>, String> {
        Err(ONLY.into())
    }
}

/// Windows Credential Manager, generic credentials only.
#[cfg(windows)]
mod store {
    use super::{Cred, c_void};

    #[repr(C)]
    struct Credential {
        flags: u32,
        kind: u32,
        target: *mut u16,
        comment: *mut u16,
        written: [u32; 2],
        blob_size: u32,
        blob: *mut u8,
        persist: u32,
        attributes: u32,
        attribute_list: *mut c_void,
        alias: *mut u16,
        user: *mut u16,
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn CredReadW(target: *const u16, kind: u32, flags: u32, out: *mut *mut Credential) -> i32;
        fn CredWriteW(cred: *const Credential, flags: u32) -> i32;
        fn CredDeleteW(target: *const u16, kind: u32, flags: u32) -> i32;
        fn CredEnumerateW(
            filter: *const u16,
            flags: u32,
            count: *mut u32,
            out: *mut *mut *mut Credential,
        ) -> i32;
        fn CredFree(buffer: *mut c_void);
    }

    const GENERIC: u32 = 1;
    const LOCAL_MACHINE: u32 = 2;
    const NOT_FOUND: i32 = 1168;
    /// `CRED_MAX_CREDENTIAL_BLOB_SIZE`
    const BLOB_MAX: usize = 2560;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }

    fn missing(e: &std::io::Error) -> bool {
        e.raw_os_error() == Some(NOT_FOUND)
    }

    /// SAFETY: `p` is null or a string that ends in a zero, as Windows returns it.
    unsafe fn text(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        let len = (0..).take_while(|&i| unsafe { *p.add(i) } != 0).count();
        String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, len) })
    }

    /// SAFETY: `c` points at a credential Windows returned and has not freed.
    unsafe fn copy(c: *const Credential) -> Cred {
        let c = unsafe { &*c };
        let blob = if c.blob.is_null() {
            Vec::new()
        } else {
            unsafe { std::slice::from_raw_parts(c.blob, c.blob_size as usize) }.to_vec()
        };
        Cred {
            user: unsafe { text(c.user) },
            blob,
        }
    }

    pub fn read(target: &str) -> Result<Option<Cred>, String> {
        let mut p = std::ptr::null_mut();
        // SAFETY: the name ends in a zero and outlives the call; `p` is freed below.
        if unsafe { CredReadW(wide(target).as_ptr(), GENERIC, 0, &mut p) } == 0 {
            let e = std::io::Error::last_os_error();
            return if missing(&e) {
                Ok(None)
            } else {
                Err(format!("Windows did not give the sign-in: {e}"))
            };
        }
        // SAFETY: the call succeeded, so `p` is one credential to be freed once.
        unsafe {
            let c = copy(p);
            CredFree(p.cast());
            Ok(Some(c))
        }
    }

    /// Windows can lose a change while another program changes a credential
    /// of its own, and still say it worked: look, and change it again.
    fn until(
        change: impl Fn() -> Result<(), String>,
        done: impl Fn() -> Result<bool, String>,
    ) -> Result<(), String> {
        for _ in 0..20 {
            change()?;
            if done()? {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        Err("Windows did not keep the change to the sign-in".into())
    }

    pub fn write(target: &str, c: &Cred) -> Result<(), String> {
        let kept = || Ok(read(target)?.is_some_and(|k| k.blob == c.blob && k.user == c.user));
        until(|| write_once(target, c), kept)
    }

    pub fn delete(target: &str) -> Result<(), String> {
        until(|| delete_once(target), || Ok(read(target)?.is_none()))
    }

    fn write_once(target: &str, c: &Cred) -> Result<(), String> {
        if c.blob.len() > BLOB_MAX {
            return Err("this sign-in is too large for Windows to keep".into());
        }
        let (mut target, mut user) = (wide(target), wide(&c.user));
        let mut blob = c.blob.clone();
        let cred = Credential {
            flags: 0,
            kind: GENERIC,
            target: target.as_mut_ptr(),
            comment: std::ptr::null_mut(),
            written: [0; 2],
            blob_size: blob.len() as u32,
            blob: blob.as_mut_ptr(),
            persist: LOCAL_MACHINE,
            attributes: 0,
            attribute_list: std::ptr::null_mut(),
            alias: std::ptr::null_mut(),
            user: user.as_mut_ptr(),
        };
        // SAFETY: every pointer is null or into a buffer that outlives the call.
        if unsafe { CredWriteW(&cred, 0) } == 0 {
            let e = std::io::Error::last_os_error();
            return Err(format!("Windows did not keep the sign-in: {e}"));
        }
        Ok(())
    }

    fn delete_once(target: &str) -> Result<(), String> {
        // SAFETY: the name ends in a zero and outlives the call.
        if unsafe { CredDeleteW(wide(target).as_ptr(), GENERIC, 0) } == 0 {
            let e = std::io::Error::last_os_error();
            if !missing(&e) {
                return Err(format!("Windows did not remove the sign-in: {e}"));
            }
        }
        Ok(())
    }

    pub fn list(prefix: &str) -> Result<Vec<(String, Cred)>, String> {
        let (mut n, mut p) = (0u32, std::ptr::null_mut());
        // SAFETY: the filter ends in a zero and outlives the call; `p` is freed below.
        if unsafe { CredEnumerateW(wide(&format!("{prefix}*")).as_ptr(), 0, &mut n, &mut p) } == 0 {
            let e = std::io::Error::last_os_error();
            return if missing(&e) {
                Ok(Vec::new())
            } else {
                Err(format!("Windows did not list the sign-ins: {e}"))
            };
        }
        // SAFETY: the call succeeded, so `p` is `n` pointers in one buffer to be freed once.
        unsafe {
            let out = std::slice::from_raw_parts(p, n as usize)
                .iter()
                .filter(|c| (***c).kind == GENERIC)
                .map(|c| (text((**c).target), copy(*c)))
                .collect();
            CredFree(p.cast());
            Ok(out)
        }
    }
}
use store::{delete, list, read, write};

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// Entries of this test only, removed when it ends; `agy`'s own is never touched.
    /// One at a time, as the companion does it: Windows mixes up changes made
    /// at the same moment.
    struct Room(
        SignIns,
        #[allow(dead_code)] std::sync::MutexGuard<'static, ()>,
    );
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    impl Room {
        fn new(name: &str) -> Room {
            let one = ONE.lock().unwrap_or_else(|e| e.into_inner());
            let at = format!("CHERNOBYL-test:{name}:{}", std::process::id());
            let all = SignIns {
                live: format!("{at}:live"),
                saved: format!("{at}:saved:"),
                file: Some(std::env::temp_dir().join(at.replace(':', "-"))),
            };
            Room(all, one)
        }
        fn sign_in(&self, account: &str, access: &str) {
            let blob =
                format!(r#"{{"token":{{"access_token":"{access}","refresh_token":"{account}"}}}}"#)
                    .into_bytes();
            let user = "antigravity".into();
            write(&self.0.live, &Cred { user, blob }).unwrap();
        }
        fn live(&self) -> String {
            String::from_utf8(read(&self.0.live).unwrap().unwrap().blob).unwrap()
        }
    }
    impl Drop for Room {
        fn drop(&mut self) {
            let _ = delete(&self.0.live);
            let _ = std::fs::remove_file(self.0.file.as_ref().unwrap());
            let _ = self.0.clear();
        }
    }

    #[test]
    fn a_switch_loses_no_sign_in_and_keeps_the_newest_token() {
        let r = Room::new("switch");
        assert!(r.0.save("Work").unwrap_err().contains("not signed in"));
        r.sign_in("one", "a1");
        let one = r.0.save("  Work ").unwrap();
        r.sign_in("two", "b1");
        let two = r.0.save("Private").unwrap();
        let names = |s: &SignIns| -> Vec<(String, bool)> {
            s.list()
                .unwrap()
                .into_iter()
                .map(|x| (x.name, x.active))
                .collect()
        };
        assert_eq!(
            names(&r.0),
            [("Private".into(), true), ("Work".into(), false)]
        );

        // agy renewed the second one since it was saved
        r.sign_in("two", "b2");
        assert_eq!(r.0.switch(&one).unwrap(), "Work");
        assert!(r.live().contains("a1"));
        assert_eq!(
            names(&r.0),
            [("Private".into(), false), ("Work".into(), true)]
        );
        r.0.switch(&two).unwrap();
        assert!(r.live().contains("b2"), "the renewed token came back");

        // one nobody saved is kept too
        r.sign_in("three", "c1");
        r.0.switch(&one).unwrap();
        assert_eq!(names(&r.0).len(), 3);
        assert!(names(&r.0).contains(&("Earlier sign-in".into(), false)));

        // the same account again is a new name, not a second entry
        assert_eq!(r.0.save("Office").unwrap(), one);
        assert_eq!(names(&r.0).len(), 3);
        r.0.remove(&two).unwrap();
        assert!(r.0.remove(&two).is_err());
        assert!(r.0.switch(&two).is_err());
        assert!(r.live().contains("a1"), "a refused switch changes nothing");
    }

    #[test]
    fn room_for_another_sign_in_and_back() {
        let r = Room::new("room");
        assert_eq!(r.0.make_room().unwrap(), None);
        r.sign_in("one", "a1");
        let id = r.0.make_room().unwrap().unwrap();
        assert!(read(&r.0.live).unwrap().is_none());
        assert!(r.0.list().unwrap().iter().all(|s| !s.active));
        r.0.switch(&id).unwrap();
        assert!(r.live().contains("a1"));
        for bad in ["", "  ", "a\nb", &"x".repeat(61)] {
            assert!(clean_name(bad).is_err());
        }
    }

    #[test]
    fn another_account_is_added_or_the_earlier_one_comes_back() {
        let r = Room::new("add");
        r.sign_in("one", "a1");
        r.0.save("Work").unwrap();
        let e = r.0.add("Private", || Ok(())).unwrap_err();
        assert!(e.contains("Work is in use again"), "{e}");
        let e = r.0.add("Private", || Err("it did not start".into()));
        assert!(e.unwrap_err().starts_with("it did not start. Work"));
        assert!(r.live().contains("a1"));
        r.0.add("Private", || {
            assert!(r.0.live().unwrap().is_none());
            r.sign_in("two", "b1");
            Ok(())
        })
        .unwrap();
        let list = r.0.list().unwrap();
        assert_eq!(list.len(), 2);
        assert!(list[0].name == "Private" && list[0].active);
        r.0.clear().unwrap();
        assert!(r.0.list().unwrap().is_empty() && r.live().contains("b1"));
        // nobody was signed in before, and nobody is after
        r.0.set_live(None).unwrap();
        assert!(!r.0.add("X", || Ok(())).unwrap_err().contains("again"));
    }

    #[test]
    fn the_file_beside_the_entry_goes_along() {
        let r = Room::new("file");
        let file = r.0.file.clone().unwrap();
        let text = || std::fs::read_to_string(&file).unwrap_or_default();
        r.sign_in("one", "a1");
        let one = r.0.save("Work").unwrap();
        r.sign_in("two", "b1");
        assert!(!file.exists(), "none is made");
        std::fs::write(&file, r.live()).unwrap();
        r.0.switch(&one).unwrap();
        assert!(text().contains("a1") && r.live().contains("a1"));
        r.0.make_room().unwrap();
        assert!(!file.exists());
        // agy kept its sign-in in the file only: it counts, and is not lost
        std::fs::write(
            &file,
            r#"{"token":{"access_token":"c1","refresh_token":"three"}}"#,
        )
        .unwrap();
        r.0.save("Third").unwrap();
        r.0.switch(&one).unwrap();
        assert!(text().contains("a1") && r.live().contains("a1"));
        assert_eq!(r.0.list().unwrap().len(), 3);
    }

    #[test]
    fn a_running_program_is_seen() {
        let me = std::env::current_exe().unwrap();
        let me = me.file_name().unwrap().to_string_lossy().to_lowercase();
        assert!(crate::ffi::programs_named(&me).unwrap() >= 1);
        assert_eq!(crate::ffi::programs_named("chernobyl-none-").unwrap(), 0);
    }

    #[test]
    fn another_form_is_refused_untouched() {
        let r = Room::new("form");
        let user = "antigravity".to_string();
        write(
            &r.0.live,
            &Cred {
                user,
                blob: b"{}".to_vec(),
            },
        )
        .unwrap();
        assert!(r.0.save("Work").is_err());
        assert!(r.0.make_room().is_err());
        assert_eq!(r.live(), "{}");
    }

    /// The owner's own computer only: says how agy keeps its sign-in, as yes and no.
    #[test]
    #[ignore = "looks at the real sign-in"]
    fn live_form() {
        let cred = read(LIVE).unwrap();
        let file = std::env::var("USERPROFILE")
            .map(|h| format!("{h}/.gemini/antigravity-cli/antigravity-oauth-token"))
            .ok()
            .and_then(|p| std::fs::read(p).ok());
        let c = cred.as_ref().map(|c| c.blob.clone());
        println!(
            "entry: {}, understood: {}",
            c.is_some(),
            c.as_deref().and_then(account_of).is_some()
        );
        println!(
            "file: {}, understood: {}",
            file.is_some(),
            file.as_deref().and_then(account_of).is_some()
        );
        println!(
            "same bytes: {}, same account: {}",
            c == file,
            c.as_deref().and_then(account_of) == file.as_deref().and_then(account_of)
        );
        println!(
            "user field: {}",
            cred.is_some_and(|c| c.user == "antigravity")
        );
    }
}
