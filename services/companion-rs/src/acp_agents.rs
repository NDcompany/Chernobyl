//! ADR-033: the agents the companion drives over the Agent Client Protocol
//! (`agy.rs` is the client, `agy_runtime.rs` its `LiveRuntime`). Adding one is
//! a row here: how it starts, where it lives, and how it is kept asking
//! before it acts. Check a new row against the real program first
//! (`docs/reverse-engineering/acp-agents.md` says how).

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// One ACP agent.
#[derive(Debug, PartialEq)]
pub struct Profile {
    /// The adapter `type` in companion.json and `Agent.kind` on the phone.
    pub kind: &'static str,
    /// As the phone shows it.
    pub name: &'static str,
    /// Looked up on PATH after `homes`.
    pub exe: &'static str,
    /// Where its installer puts it: an environment variable, then the path under it.
    pub homes: &'static [(&'static str, &'static str)],
    /// Starts ACP on stdio. Never a flag that skips approvals.
    pub args: &'static [&'static str],
    /// Set for the child, over anything inherited: keeps it asking.
    pub env: &'static [(&'static str, &'static str)],
    /// The phone's permission modes and the agent's names for them, the
    /// asking one first. The agent never runs in a mode that is not listed:
    /// a session it opens in another one is moved to the first before its
    /// first prompt, and the prompt fails when that is refused.
    pub modes: &'static [(&'static str, &'static str)],
    /// Slash commands that switch approvals off: not offered, and refused.
    pub blocked: &'static [&'static str],
    /// A prompt sent mid-turn joins the running turn.
    pub steers: bool,
    /// What was checked, for the capability list.
    pub checked: &'static str,
}

pub static AGENTS: [Profile; 5] = [
    Profile {
        kind: "antigravity",
        name: "Antigravity",
        exe: "agy.exe",
        homes: &[("LOCALAPPDATA", r"agy\bin\agy.exe")],
        args: &["acp"],
        env: &[],
        modes: &[
            ("default", "default"),
            ("acceptEdits", "accept-edits"),
            ("plan", "plan"),
        ],
        blocked: &[],
        steers: true,
        checked: "agy acp (Agent Client Protocol) verified live against agy 1.5.6",
    },
    Profile {
        kind: "hermes",
        name: "Hermes",
        exe: "hermes.exe",
        homes: &[("LOCALAPPDATA", r"hermes\bin\hermes.exe")],
        args: &["acp"],
        env: &[("HERMES_YOLO_MODE", "0")],
        modes: &[("default", "default"), ("acceptEdits", "accept_edits")],
        blocked: &["yolo"],
        steers: false,
        checked: "hermes acp verified live against Hermes 1.1.1",
    },
    Profile {
        kind: "goose",
        name: "Goose",
        exe: "goose.exe",
        homes: &[("USERPROFILE", r".local\bin\goose.exe")],
        args: &["acp"],
        // it approves everything unless told otherwise
        env: &[("GOOSE_MODE", "approve")],
        modes: &[("default", "approve")],
        blocked: &["mode"],
        steers: false,
        checked: "goose acp verified live against Goose 1.64.0",
    },
    Profile {
        kind: "copilot",
        name: "Copilot",
        exe: "copilot.exe",
        homes: &[],
        args: &["--acp"],
        env: &[("COPILOT_ALLOW_ALL", "false")],
        modes: &[],
        blocked: &["allow-all", "yolo", "permissions", "autopilot"],
        steers: false,
        checked: "copilot --acp verified live against Copilot CLI 1.0.129",
    },
    Profile {
        kind: "crush",
        name: "Crush",
        exe: "crush.exe",
        homes: &[],
        // its settings may say not to ask; this wins over them
        args: &["acp", "--normal"],
        env: &[],
        modes: &[],
        blocked: &["yolo", "sysadmin"],
        steers: false,
        checked: "crush acp verified live against Crush 1.2.1",
    },
];

/// The profile for an adapter `type`, when it is an ACP agent.
pub fn profile(kind: &str) -> Option<&'static Profile> {
    AGENTS.iter().find(|p| p.kind == kind)
}

impl Profile {
    /// Its installer's copy, or the bare name for PATH.
    pub fn default_binary(&self, var: impl Fn(&str) -> Option<std::ffi::OsString>) -> PathBuf {
        self.homes
            .iter()
            .filter_map(|(v, rel)| Some(Path::new(&var(v)?).join(rel)))
            .find(|p| p.is_file())
            .unwrap_or_else(|| PathBuf::from(self.exe))
    }

    /// Where it is on this PC, for `--agents`: the installer's copy, else an
    /// absolute PATH directory.
    pub fn find(
        &self,
        var: impl Fn(&str) -> Option<std::ffi::OsString>,
        path: Option<&OsStr>,
    ) -> Option<PathBuf> {
        let installed = self.default_binary(var);
        if installed.is_absolute() {
            return Some(installed);
        }
        path.into_iter()
            .flat_map(std::env::split_paths)
            .filter(|d| d.is_absolute())
            .map(|d| d.join(self.exe))
            .find(|p| p.is_file())
    }

    /// The phone's name for one of the agent's modes.
    pub fn phone_mode(&self, native: &str) -> Option<&'static str> {
        self.modes
            .iter()
            .find(|(_, n)| *n == native)
            .map(|(p, _)| *p)
    }

    /// A prompt that would switch approvals off (`/allow-all on`).
    pub fn is_blocked(&self, prompt: &str) -> bool {
        prompt
            .trim_start()
            .strip_prefix('/')
            .and_then(|r| r.split_whitespace().next())
            .is_some_and(|c| self.blocked.iter().any(|b| b.eq_ignore_ascii_case(c)))
    }
}
