//! Protocol v2 — exact Rust port of `@chernobyl/protocol` + the domain
//! permission authority. Validators mirror `isClientMessage` field-for-field;
//! entities serialize to the same JSON the mobile app already consumes.

use crate::json::{self, Json};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub const PROTOCOL_VERSION: u32 = 2;
/// ADR-015: the live transcript extension (additive, protocol stays 2).
pub const FEATURE_TRANSCRIPT: &str = "transcript.v1";
/// ADR-016: workspace files (read-only) and git (additive, protocol stays 2).
pub const FEATURE_WORKSPACE: &str = "workspace.v1";
/// ADR-020: the opt-in one-shot terminal, advertised only while
/// `terminal.enabled` is true in companion.json.
pub const FEATURE_TERMINAL: &str = "terminal.v1";
/// ADR-026: `set_auto_approve` per session (additive, protocol stays 2).
pub const FEATURE_AUTO_APPROVE: &str = "auto-approve.v1";
/// ADR-027: `accounts_read` (additive, protocol stays 2).
pub const FEATURE_ACCOUNTS: &str = "accounts.v1";
/// ADR-028: `work_read` (additive, protocol stays 2).
pub const FEATURE_WORK: &str = "work.v1";
/// ADR-029: `profile_set` (additive, protocol stays 2).
pub const FEATURE_PROFILE: &str = "profile.v1";
/// ADR-029 §5: `profile_set` with `at`, and `profile` back (additive).
pub const FEATURE_PROFILE_SYNC: &str = "profile.v2";
/// ADR-032: `device_set`, a phone says what it is called (additive).
pub const FEATURE_DEVICES: &str = "devices.v1";
/// ADR-029: the most base64 characters of its picture.
const PROFILE_PICTURE_MAX: usize = 60_000;
/// What `hello_ack.features` advertises.
pub const FEATURES: &[&str] = &[
    FEATURE_TRANSCRIPT,
    FEATURE_WORKSPACE,
    FEATURE_AUTO_APPROVE,
    FEATURE_ACCOUNTS,
    FEATURE_WORK,
    FEATURE_PROFILE,
    FEATURE_PROFILE_SYNC,
    FEATURE_DEVICES,
];
/// [`FEATURES`] plus the terminal, for a companion that turned it on.
pub const FEATURES_WITH_TERMINAL: &[&str] = &[
    FEATURE_TRANSCRIPT,
    FEATURE_WORKSPACE,
    FEATURE_AUTO_APPROVE,
    FEATURE_ACCOUNTS,
    FEATURE_WORK,
    FEATURE_PROFILE,
    FEATURE_PROFILE_SYNC,
    FEATURE_DEVICES,
    FEATURE_TERMINAL,
];
pub const PERMISSION_TTL_MS: i64 = 120_000;
/// ADR-015: presentation expiry of runtime-sourced requests. None of the
/// runtimes expires a request itself (PRD §13.4); mock and demo keep 120 s.
pub const LIVE_PERMISSION_TTL_MS: i64 = 24 * 60 * 60 * 1000;
pub const HEARTBEAT_MS: u64 = 15_000;
pub const HEARTBEAT_MISS_LIMIT: u32 = 3;

static SEQ: AtomicU64 = AtomicU64::new(0);

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// `${prefix}_${base36(time)}${base36(seq)}` — same shape as the TS nextId.
pub fn next_id(prefix: &str) -> String {
    let seq = SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    format!("{}_{:x}{}", prefix, now_ms(), seq)
}

/* ------------------------------------------------------------------ */
/* Entities                                                            */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, PartialEq)]
pub struct Host {
    pub id: String,
    pub name: String,
    pub kind: String, // local | remote
    pub platform: String,
    pub address: String,
    pub status: String, // connected | connecting | offline
    pub last_seen_at: i64,
    /// ADR-009 provenance: demo data from the mock seed/engine. Serialized
    /// only when true, so real-adapter output stays byte-identical.
    pub simulated: bool,
}

impl Host {
    pub fn to_json(&self) -> Json {
        let mut fields = vec![
            ("id", json::s(&self.id)),
            ("name", json::s(&self.name)),
            ("kind", json::s(&self.kind)),
            ("platform", json::s(&self.platform)),
            ("address", json::s(&self.address)),
            ("status", json::s(&self.status)),
            ("lastSeenAt", Json::Int(self.last_seen_at)),
        ];
        if self.simulated {
            fields.push(("simulated", Json::Bool(true)));
        }
        json::obj(fields)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Agent {
    pub id: String,
    pub host_id: String,
    pub kind: String,
    pub name: String,
    pub state: String, // online | busy | idle | offline
    pub capabilities: Vec<String>,
    pub accepts_new_session: bool,
    /// ADR-009 provenance, same rule as `Host::simulated`.
    pub simulated: bool,
    /// ADR-015: present only for runtimes that stream a live transcript.
    pub live: Option<AgentLive>,
}

impl Agent {
    pub fn to_json(&self) -> Json {
        let mut fields = vec![
            ("id", json::s(&self.id)),
            ("hostId", json::s(&self.host_id)),
            ("kind", json::s(&self.kind)),
            ("name", json::s(&self.name)),
            ("state", json::s(&self.state)),
            (
                "capabilities",
                Json::Arr(self.capabilities.iter().map(|c| json::s(c)).collect()),
            ),
            ("acceptsNewSession", Json::Bool(self.accepts_new_session)),
        ];
        if self.simulated {
            fields.push(("simulated", Json::Bool(true)));
        }
        if let Some(live) = &self.live {
            fields.push(("live", live.to_json()));
        }
        json::obj(fields)
    }
}

/// ADR-015 `Agent.live`: what the phone may do with this runtime's sessions.
#[derive(Debug, Clone, PartialEq)]
pub struct AgentLive {
    pub prompt_while_busy: &'static str, // merge | queue | none
    pub interrupt: bool,
    /// `session_end` supported (Claude).
    pub end: bool,
    /// Claude: default | acceptEdits | plan. Serialized only when non-empty.
    pub permission_modes: Vec<String>,
    /// Spawning runtimes only. Serialized only when non-empty.
    pub workspaces: Vec<LiveWorkspace>,
    /// ADR-017 composer features (model | images | commands | context |
    /// rename); the phone hides what is missing. Serialized only when non-empty.
    pub composer: Vec<&'static str>,
    /// ADR-021/022: the models a new session may start with, (value, label),
    /// for runtimes whose ids are not Claude Code's aliases. Serialized only
    /// when non-empty.
    pub models: Vec<(String, String)>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LiveWorkspace {
    pub id: String,
    pub label: String,
    pub path: String,
}

impl AgentLive {
    fn to_json(&self) -> Json {
        let mut fields = vec![
            ("transcript", Json::Bool(true)),
            ("promptWhileBusy", json::s(self.prompt_while_busy)),
            ("interrupt", Json::Bool(self.interrupt)),
            ("end", Json::Bool(self.end)),
        ];
        if !self.permission_modes.is_empty() {
            fields.push((
                "permissionModes",
                Json::Arr(self.permission_modes.iter().map(|m| json::s(m)).collect()),
            ));
        }
        if !self.composer.is_empty() {
            let list = self.composer.iter().map(|c| json::s(c)).collect();
            fields.push(("composer", Json::Arr(list)));
        }
        if !self.models.is_empty() {
            let list = self
                .models
                .iter()
                .map(|(v, l)| json::obj(vec![("value", json::s(v)), ("label", json::s(l))]))
                .collect();
            fields.push(("models", Json::Arr(list)));
        }
        if !self.workspaces.is_empty() {
            fields.push((
                "workspaces",
                Json::Arr(
                    self.workspaces
                        .iter()
                        .map(|w| {
                            json::obj(vec![
                                ("id", json::s(&w.id)),
                                ("label", json::s(&w.label)),
                                ("path", json::s(&w.path)),
                            ])
                        })
                        .collect(),
                ),
            ));
        }
        json::obj(fields)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OutputLine {
    pub id: String,
    pub ts: i64,
    pub stream: String, // stdout | stderr | system
    pub text: String,
}

impl OutputLine {
    pub fn to_json(&self) -> Json {
        json::obj(vec![
            ("id", json::s(&self.id)),
            ("ts", Json::Int(self.ts)),
            ("stream", json::s(&self.stream)),
            ("text", json::s(&self.text)),
        ])
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct SessionStep {
    pub id: String,
    pub label: String,
    pub status: String, // done | active | pending
}

impl SessionStep {
    fn to_json(&self) -> Json {
        json::obj(vec![
            ("id", json::s(&self.id)),
            ("label", json::s(&self.label)),
            ("status", json::s(&self.status)),
        ])
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct FileChange {
    pub path: String,
    pub additions: i64,
    pub deletions: i64,
    pub status: String, // modified | added | removed
}

impl FileChange {
    fn to_json(&self) -> Json {
        json::obj(vec![
            ("path", json::s(&self.path)),
            ("additions", Json::Int(self.additions)),
            ("deletions", Json::Int(self.deletions)),
            ("status", json::s(&self.status)),
        ])
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Session {
    pub id: String,
    pub agent_id: String,
    pub host_id: String,
    pub title: String,
    pub project: String,
    pub status: String, // running | waiting | completed | interrupted | idle
    pub progress: i64,  // 0..100
    pub created_at: i64,
    pub last_activity_at: i64,
    pub prompt: Option<String>,
    pub timeline: Vec<SessionStep>,
    pub output: Vec<OutputLine>,
    pub files: Vec<FileChange>,
    /// ADR-015: a transcript stream exists for this session. Serialized only
    /// when true (the `simulated` precedent).
    pub transcript: bool,
    /// ADR-018: a Claude Code session another process on the PC (a
    /// terminal, VS Code) is writing right now. Serialized only when true.
    pub live_pc: bool,
    /// ADR-018: the title of the session this one was forked from.
    pub forked_from: Option<String>,
    /// ADR-026: the companion approves this session's requests itself. Set by
    /// the engine on everything it sends out, never by a runtime. Serialized
    /// only when true.
    pub auto_approve: bool,
}

impl Session {
    pub fn to_json(&self) -> Json {
        let mut fields = vec![
            ("id", json::s(&self.id)),
            ("agentId", json::s(&self.agent_id)),
            ("hostId", json::s(&self.host_id)),
            ("title", json::s(&self.title)),
            ("project", json::s(&self.project)),
            ("status", json::s(&self.status)),
            ("progress", Json::Int(self.progress)),
            ("createdAt", Json::Int(self.created_at)),
            ("lastActivityAt", Json::Int(self.last_activity_at)),
            (
                "timeline",
                Json::Arr(self.timeline.iter().map(|t| t.to_json()).collect()),
            ),
            (
                "output",
                Json::Arr(self.output.iter().map(|o| o.to_json()).collect()),
            ),
            (
                "files",
                Json::Arr(self.files.iter().map(|f| f.to_json()).collect()),
            ),
        ];
        if let Some(p) = &self.prompt {
            fields.push(("prompt", json::s(p)));
        }
        if self.transcript {
            fields.push(("transcript", Json::Bool(true)));
        }
        if self.live_pc {
            fields.push(("livePc", Json::Bool(true)));
        }
        if let Some(t) = &self.forked_from {
            fields.push(("forkedFrom", json::s(t)));
        }
        if self.auto_approve {
            fields.push(("autoApprove", Json::Bool(true)));
        }
        json::obj(fields)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct PermissionRequest {
    pub id: String,
    pub native_request_id: String,
    pub session_id: String,
    pub agent_id: String,
    pub host_id: String,
    pub action: String, // shell | file-write | network | agent-control
    pub title: String,
    pub command: String,
    pub args: Vec<String>,
    pub directory: Option<String>,
    pub risk: String,   // low | medium | high
    pub status: String, // pending | stale | expired | approved | rejected
    pub supported_decisions: Vec<String>,
    pub revision: i64,
    pub fingerprint: Option<String>,
    pub requested_at: i64,
    pub expires_at: i64,
    pub context: String,
    pub decided_at: Option<i64>,
    pub decision: Option<String>,
    /// ADR-015 extras, serialized only when present (the `simulated`
    /// precedent): the transcript tool item this request belongs to, the
    /// runtime's own options (never empty when present, always one reject),
    /// and the request detail (built by the transcript.rs helpers).
    pub tool_item_id: Option<String>,
    pub options: Vec<PermissionOption>,
    pub detail: Option<Json>,
    /// ADR-018: asked by a Claude Code session on the PC through the
    /// `PermissionRequest` hook. Serialized only when true.
    pub from_pc: bool,
    /// ADR-032: what the phone that answers is called; serialized once there
    /// is a decision.
    pub decided_by: Option<String>,
}

impl PermissionRequest {
    pub fn to_json(&self) -> Json {
        let mut fields = vec![
            ("id", json::s(&self.id)),
            ("nativeRequestId", json::s(&self.native_request_id)),
            ("sessionId", json::s(&self.session_id)),
            ("agentId", json::s(&self.agent_id)),
            ("hostId", json::s(&self.host_id)),
            ("action", json::s(&self.action)),
            ("title", json::s(&self.title)),
            ("command", json::s(&self.command)),
            (
                "args",
                Json::Arr(self.args.iter().map(|a| json::s(a)).collect()),
            ),
            ("risk", json::s(&self.risk)),
            ("status", json::s(&self.status)),
            (
                "supportedDecisions",
                Json::Arr(
                    self.supported_decisions
                        .iter()
                        .map(|d| json::s(d))
                        .collect(),
                ),
            ),
            ("revision", Json::Int(self.revision)),
            ("requestedAt", Json::Int(self.requested_at)),
            ("expiresAt", Json::Int(self.expires_at)),
            ("context", json::s(&self.context)),
        ];
        if let Some(d) = &self.directory {
            fields.push(("directory", json::s(d)));
        }
        if let Some(f) = &self.fingerprint {
            fields.push(("fingerprint", json::s(f)));
        }
        if let Some(t) = self.decided_at {
            fields.push(("decidedAt", Json::Int(t)));
        }
        if let Some(d) = &self.decision {
            fields.push(("decision", json::s(d)));
            if let Some(by) = &self.decided_by {
                fields.push(("decidedBy", json::s(by)));
            }
        }
        if let Some(t) = &self.tool_item_id {
            fields.push(("toolItemId", json::s(t)));
        }
        if !self.options.is_empty() {
            fields.push((
                "options",
                Json::Arr(self.options.iter().map(|o| o.to_json()).collect()),
            ));
        }
        if let Some(d) = &self.detail {
            fields.push(("detail", d.clone()));
        }
        if self.from_pc {
            fields.push(("fromPc", Json::Bool(true)));
        }
        json::obj(fields)
    }
}

/// ADR-015: one of the runtime's own choices for a permission request.
#[derive(Debug, Clone, PartialEq)]
pub struct PermissionOption {
    pub id: String,
    pub decision: String, // approve-once | approve-session | reject
    pub label: String,
    pub rule: Option<String>,
    pub scope: &'static str, // once | session | persistent
    pub destination: Option<String>,
    pub takes_message: bool,
    pub stops_turn: bool,
}

impl PermissionOption {
    pub fn to_json(&self) -> Json {
        let mut fields = vec![
            ("id", json::s(&self.id)),
            ("decision", json::s(&self.decision)),
            ("label", json::s(&self.label)),
            ("scope", json::s(self.scope)),
        ];
        if let Some(r) = &self.rule {
            fields.push(("rule", json::s(r)));
        }
        if let Some(d) = &self.destination {
            fields.push(("destination", json::s(d)));
        }
        if self.takes_message {
            fields.push(("takesMessage", Json::Bool(true)));
        }
        if self.stops_turn {
            fields.push(("stopsTurn", Json::Bool(true)));
        }
        json::obj(fields)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ActivityEvent {
    pub id: String,
    pub ts: i64,
    pub kind: String, // session | permission | host | agent
    pub text: String,
    pub ref_id: Option<String>,
}

impl ActivityEvent {
    pub fn to_json(&self) -> Json {
        let mut fields = vec![
            ("id", json::s(&self.id)),
            ("ts", Json::Int(self.ts)),
            ("kind", json::s(&self.kind)),
            ("text", json::s(&self.text)),
        ];
        if let Some(r) = &self.ref_id {
            fields.push(("refId", json::s(r)));
        }
        json::obj(fields)
    }
}

#[derive(Debug, Clone, Default)]
pub struct Snapshot {
    pub hosts: Vec<Host>,
    pub agents: Vec<Agent>,
    pub sessions: Vec<Session>,
    pub permissions: Vec<PermissionRequest>,
    pub activity: Vec<ActivityEvent>,
}

impl Snapshot {
    pub fn to_json(&self) -> Json {
        json::obj(vec![
            (
                "hosts",
                Json::Arr(self.hosts.iter().map(|h| h.to_json()).collect()),
            ),
            (
                "agents",
                Json::Arr(self.agents.iter().map(|a| a.to_json()).collect()),
            ),
            (
                "sessions",
                Json::Arr(self.sessions.iter().map(|s| s.to_json()).collect()),
            ),
            (
                "permissions",
                Json::Arr(self.permissions.iter().map(|p| p.to_json()).collect()),
            ),
            (
                "activity",
                Json::Arr(self.activity.iter().map(|e| e.to_json()).collect()),
            ),
        ])
    }
}

/* ------------------------------------------------------------------ */
/* Client messages (trust boundary)                                    */
/* ------------------------------------------------------------------ */

/// ADR-017 composer bounds (TS `PROMPT_IMAGES_MAX` etc. match). The whole
/// prompt travels in one WebSocket frame (`ws::MAX_PAYLOAD_BYTES`, sealed
/// as base64), so the images share about 180,000 base64 chars (about 131 KiB
/// of JPEG); the phone checks the sealed frame size before it sends.
pub const PROMPT_IMAGES_MAX: usize = 4;
pub const PROMPT_IMAGES_DATA_MAX: usize = 180_000;
pub const SESSION_TITLE_MAX: usize = 80;
const MODEL_MAX: usize = 64;
const MODEL_ALIASES: [&str; 6] = ["default", "opus", "sonnet", "haiku", "fable", "opusplan"];

/// One prompt image: `media_type` is png | jpeg | webp | gif, `data` is
/// base64 that starts with that format's magic bytes. Never journaled,
/// never put in a transcript (only a count is).
#[derive(Debug, Clone, PartialEq)]
pub struct PromptImage {
    pub media_type: String,
    pub data: String,
}

/// A model the phone may pick (TS `isModelName`): a Claude Code model
/// (`is_claude_model`), an OpenCode `provider/model` id (`is_provider_model`)
/// or a runtime's model id (`is_runtime_model`, ADR-022), nothing a shell or
/// flag parser could misread. Each runtime checks the id against its own models.
pub fn is_model_name(s: &str) -> bool {
    is_model(s)
}

/// A runtime's own model name (Codex `gpt-6-luna`, Antigravity
/// `gemini-3.8-flash-low`): lowercase letters, digits, `.`, `_`, `-`, at most
/// 64, starting and ending with a letter or digit.
pub fn is_runtime_model(s: &str) -> bool {
    let edge = |b: Option<&u8>| b.is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    s.len() <= MODEL_MAX
        && edge(s.as_bytes().first())
        && edge(s.as_bytes().last())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
}

/// Any model the wire accepts (see `is_model_name`).
pub fn is_model(s: &str) -> bool {
    is_claude_model(s) || is_provider_model(s) || is_runtime_model(s)
}

/// ADR-017: a Claude Code alias or a full `claude-…` id (what `--model` and
/// `set_model` take).
pub fn is_claude_model(s: &str) -> bool {
    MODEL_ALIASES.contains(&s)
        || s.strip_prefix("claude-").is_some_and(|rest| {
            !rest.is_empty()
                && s.len() <= MODEL_MAX
                && rest
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

/// ADR-021: an OpenCode `providerID/modelID` (`ollama/qwen3.5:4b`,
/// `openrouter/anthropic/claude-x`), at most 64 characters. It travels as
/// JSON to OpenCode, never as an argument.
pub fn is_provider_model(s: &str) -> bool {
    let Some((provider, model)) = s.split_once('/') else {
        return false;
    };
    let word = |p: &str, extra: &[u8]| {
        !p.is_empty()
            && !p.starts_with(['-', '/'])
            && p.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b) || extra.contains(&b))
    };
    s.len() <= MODEL_MAX && word(provider, b"") && word(model, b":/@+")
}

/// TS `isPromptImage`: a whitelisted media type, strict base64 whose first
/// bytes are that format's signature.
fn image_ok(media_type: &str, data: &str) -> bool {
    let magic = match media_type {
        "image/png" => "iVBORw0KGgo",
        "image/jpeg" => "/9j/",
        "image/gif" => "R0lGOD",
        "image/webp" => "UklGR",
        _ => return false,
    };
    let body = data.trim_end_matches('=');
    data.len() <= PROMPT_IMAGES_DATA_MAX
        && data.len().is_multiple_of(4)
        && data.len() - body.len() <= 2
        && data.starts_with(magic)
        && body
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

/// ADR-017 `images`: absent → empty; otherwise ≤ 4 valid images whose data
/// totals ≤ 180,000 chars.
fn opt_images(obj: &Json) -> Option<Vec<PromptImage>> {
    let Some(v) = json::get(obj, "images") else {
        return Some(Vec::new());
    };
    let list = json::as_arr(v).filter(|l| l.len() <= PROMPT_IMAGES_MAX)?;
    let images = list
        .iter()
        .map(|im| {
            let media_type = json::get_str(im, "mediaType")?;
            let data = json::get_str(im, "data")?;
            image_ok(media_type, data).then(|| PromptImage {
                media_type: media_type.to_string(),
                data: data.to_string(),
            })
        })
        .collect::<Option<Vec<_>>>()?;
    (images.iter().map(|i| i.data.len()).sum::<usize>() <= PROMPT_IMAGES_DATA_MAX).then_some(images)
}

/// TS `isSessionTitle`: 1-80 UTF-16 units, not blank, no control characters.
fn title_ok(t: &str) -> bool {
    fits(t, SESSION_TITLE_MAX) && !t.trim().is_empty() && !t.chars().any(char::is_control)
}

#[derive(Debug, Clone, PartialEq)]
pub enum ClientMsg {
    Hello {
        client_id: String,
        protocol: f64,
    },
    Ping {
        command_id: String,
    },
    /// ADR-027: the accounts and limits of the agent programs. Never
    /// journaled. `refresh` skips a recent answer.
    AccountsRead {
        command_id: String,
        refresh: bool,
    },
    /// ADR-028: what works for a session besides its conversation, or one
    /// sub-agent's own conversation. Never journaled.
    WorkRead {
        command_id: String,
        session_id: String,
        /// passed `session_work::is_agent_id`
        agent_id: Option<String>,
    },
    /// ADR-034: another saved sign-in for an agent, both as `accounts_result`
    /// named them. Never journaled.
    SignInSwitch {
        command_id: String,
        agent_id: String,
        sign_in_id: String,
    },
    /// ADR-032: what this phone is called. Which phone it is comes from its
    /// encrypted session, never from the message.
    DeviceSet {
        command_id: String,
        /// passed [`device_name`]
        name: String,
    },
    /// ADR-029: the person's name, picture and theme, for the app on the
    /// computer. Never journaled.
    ProfileSet {
        command_id: String,
        name: String,
        /// `system`, `light` or `dark`; `None` from an app that has no theme
        theme: Option<String>,
        /// base64 of a JPEG
        picture: Option<String>,
        /// when the person last changed the name or picture (Unix ms); 0 when
        /// they never did, `None` from an app that does not say
        at: Option<i64>,
    },
    CreateSession {
        command_id: String,
        agent_id: String,
        title: String,
        prompt: String,
        project: Option<String>,
        /// ADR-017: Claude only; other runtimes refuse a non-empty list.
        images: Vec<PromptImage>,
        /// ADR-017: `--model` at spawn (`is_model`), Claude only.
        model: Option<String>,
    },
    SubmitPrompt {
        command_id: String,
        session_id: String,
        text: String,
        /// ADR-017: Claude only; other runtimes refuse a non-empty list.
        images: Vec<PromptImage>,
        /// ADR-018: continue a Claude Code session on disk as a NEW session
        /// (`--resume <id> --fork-session`); the ack names the new id.
        fork: bool,
    },
    Interrupt {
        command_id: String,
        session_id: String,
    },
    PermissionDecision {
        command_id: String,
        permission_id: String,
        decision: String,
        revision: f64,
        /// ADR-015: a PermissionOption id; its bucket must equal `decision`.
        option_id: Option<String>,
        /// ADR-015: free-text reason the model sees.
        message: Option<String>,
        /// ADR-015: question id → chosen labels or free text.
        answers: Vec<(String, Vec<String>)>,
    },
    ListState {
        command_id: String,
    },
    /// ADR-015 live sessions. Subscribe/unsubscribe are non-mutating (no
    /// journal row); the other five are persisted before execution.
    SessionSubscribe {
        command_id: String,
        session_id: String,
        epoch: Option<String>,
        after_seq: Option<u64>,
    },
    SessionUnsubscribe {
        command_id: String,
        session_id: String,
    },
    SessionEnd {
        command_id: String,
        session_id: String,
    },
    /// `mode` is whitelisted: default | acceptEdits | plan.
    SetPermissionMode {
        command_id: String,
        session_id: String,
        mode: String,
    },
    /// `flow` is whitelisted: desktop | phone-callback.
    McpAuth {
        command_id: String,
        session_id: String,
        server: String,
        flow: String,
    },
    /// `callback_url` carries a one-time OAuth code: it is journaled as
    /// "<redacted>" and must never be logged.
    McpAuthCallback {
        command_id: String,
        session_id: String,
        server: String,
        callback_url: String,
    },
    /// §4.7 "Reconnect a failed server".
    McpReconnect {
        command_id: String,
        session_id: String,
        server: String,
    },
    /// ADR-017: Claude `set_model`; `model` passed `is_model`.
    SetModel {
        command_id: String,
        session_id: String,
        model: String,
    },
    /// ADR-017: Claude `rename_session`; `title` passed `title_ok`.
    RenameSession {
        command_id: String,
        session_id: String,
        title: String,
    },
    /// ADR-026: the companion approves this session's requests itself, or
    /// stops doing so. Never a permission mode: the agent still asks.
    SetAutoApprove {
        command_id: String,
        session_id: String,
        on: bool,
    },
    /// ADR-016: one workspace file or git action. `workspace_id` names an
    /// allow-listed `Agent.live.workspaces` entry; paths are checked by
    /// `workspace.rs`, never here. Reads are answered with a
    /// `workspace_result` then an ack; mutations get the G1 lifecycle.
    Workspace {
        command_id: String,
        workspace_id: String,
        op: WorkspaceOp,
    },
    /// E2E handshake, step 1 (ADR-011): request to connect as `device_id`.
    /// Plaintext; the server answers with a fresh nonce+salt to bind the proof.
    /// `cnonce` is the client's fresh 16-byte nonce (base64), bound into both
    /// proofs and the keys. Optional here so the server can answer a missing
    /// or malformed one with an explicit `hs_err` (security review 2026-10-25).
    HsHello {
        device_id: String,
        cnonce: Option<String>,
    },
    /// E2E handshake, step 2: HMAC proof of PSK knowledge over the server's
    /// fresh nonce+salt (base64 of the 32-byte HMAC).
    HsProof {
        proof: String,
    },
}

impl ClientMsg {
    pub fn command_id(&self) -> Option<&str> {
        match self {
            ClientMsg::Hello { .. } | ClientMsg::HsHello { .. } | ClientMsg::HsProof { .. } => None,
            ClientMsg::Ping { command_id }
            | ClientMsg::AccountsRead { command_id, .. }
            | ClientMsg::WorkRead { command_id, .. }
            | ClientMsg::ProfileSet { command_id, .. }
            | ClientMsg::DeviceSet { command_id, .. }
            | ClientMsg::SignInSwitch { command_id, .. }
            | ClientMsg::CreateSession { command_id, .. }
            | ClientMsg::SubmitPrompt { command_id, .. }
            | ClientMsg::Interrupt { command_id, .. }
            | ClientMsg::PermissionDecision { command_id, .. }
            | ClientMsg::ListState { command_id }
            | ClientMsg::SessionSubscribe { command_id, .. }
            | ClientMsg::SessionUnsubscribe { command_id, .. }
            | ClientMsg::SessionEnd { command_id, .. }
            | ClientMsg::SetPermissionMode { command_id, .. }
            | ClientMsg::McpAuth { command_id, .. }
            | ClientMsg::McpAuthCallback { command_id, .. }
            | ClientMsg::McpReconnect { command_id, .. }
            | ClientMsg::SetModel { command_id, .. }
            | ClientMsg::RenameSession { command_id, .. }
            | ClientMsg::SetAutoApprove { command_id, .. }
            | ClientMsg::Workspace { command_id, .. } => Some(command_id),
        }
    }

    pub fn is_mutating(&self) -> bool {
        match self {
            ClientMsg::Workspace { op, .. } => op.is_mutating(),
            _ => matches!(
                self,
                ClientMsg::CreateSession { .. }
                    | ClientMsg::SubmitPrompt { .. }
                    | ClientMsg::Interrupt { .. }
                    | ClientMsg::PermissionDecision { .. }
                    | ClientMsg::SessionEnd { .. }
                    | ClientMsg::SetPermissionMode { .. }
                    | ClientMsg::McpAuth { .. }
                    | ClientMsg::McpAuthCallback { .. }
                    | ClientMsg::McpReconnect { .. }
                    | ClientMsg::SetModel { .. }
                    | ClientMsg::RenameSession { .. }
                    | ClientMsg::SetAutoApprove { .. }
            ),
        }
    }
}

/// ADR-016 workspace actions. Paths are workspace-relative with `/` or `\`;
/// shape is checked at the trust boundary, containment by `workspace.rs`.
#[derive(Debug, Clone, PartialEq)]
pub enum WorkspaceOp {
    /// `path` "" = the workspace root.
    FsList {
        path: String,
    },
    FsRead {
        path: String,
    },
    GitStatus,
    /// `path` None = every changed file.
    GitDiff {
        path: Option<String>,
        staged: bool,
    },
    GitStage {
        paths: Vec<String>,
    },
    GitUnstage {
        paths: Vec<String>,
    },
    GitCommit {
        message: String,
    },
    GitPush,
    /// ADR-016 addendum: fast-forward the current branch from its upstream.
    GitPull,
    /// ADR-020: one command line through the shell, cwd = the workspace.
    TerminalRun {
        command: String,
    },
    /// ADR-020: kill the workspace's running command (its process tree).
    /// Not journaled: the run's own `command_result` records the stop.
    TerminalStop,
}

/// ADR-016 bounds shared with the TS validator.
pub const WS_PATH_MAX: usize = 1024;
pub const WS_PATHS_MAX: usize = 256;
pub const WS_MESSAGE_MAX: usize = 4096;
pub const WS_ID_MAX: usize = 64;
/// ADR-020: one terminal command line, in UTF-16 units.
pub const TERMINAL_COMMAND_MAX: usize = 4096;

impl WorkspaceOp {
    /// The wire `type` (also the journal's command kind).
    pub fn kind(&self) -> &'static str {
        match self {
            WorkspaceOp::FsList { .. } => "fs_list",
            WorkspaceOp::FsRead { .. } => "fs_read",
            WorkspaceOp::GitStatus => "git_status",
            WorkspaceOp::GitDiff { .. } => "git_diff",
            WorkspaceOp::GitStage { .. } => "git_stage",
            WorkspaceOp::GitUnstage { .. } => "git_unstage",
            WorkspaceOp::GitCommit { .. } => "git_commit",
            WorkspaceOp::GitPush => "git_push",
            WorkspaceOp::GitPull => "git_pull",
            WorkspaceOp::TerminalRun { .. } => "terminal_run",
            WorkspaceOp::TerminalStop => "terminal_stop",
        }
    }

    pub fn is_mutating(&self) -> bool {
        matches!(
            self,
            WorkspaceOp::GitStage { .. }
                | WorkspaceOp::GitUnstage { .. }
                | WorkspaceOp::GitCommit { .. }
                | WorkspaceOp::GitPush
                | WorkspaceOp::GitPull
                | WorkspaceOp::TerminalRun { .. }
        )
    }

    /// The message as the phone sent it (journal payload). A terminal
    /// command line is redacted: the journal keeps what ran, not a secret
    /// typed into it.
    pub fn to_json(&self, command_id: &str, workspace_id: &str) -> Json {
        let mut fields = vec![
            ("type", json::s(self.kind())),
            ("commandId", json::s(command_id)),
            ("workspaceId", json::s(workspace_id)),
        ];
        let list = |ps: &[String]| Json::Arr(ps.iter().map(|p| json::s(p)).collect());
        match self {
            WorkspaceOp::FsList { path } | WorkspaceOp::FsRead { path } => {
                fields.push(("path", json::s(path)))
            }
            WorkspaceOp::GitDiff { path, staged } => {
                if let Some(p) = path {
                    fields.push(("path", json::s(p)));
                }
                fields.push(("staged", Json::Bool(*staged)));
            }
            WorkspaceOp::GitStage { paths } | WorkspaceOp::GitUnstage { paths } => {
                fields.push(("paths", list(paths)))
            }
            WorkspaceOp::GitCommit { message } => fields.push(("message", json::s(message))),
            WorkspaceOp::TerminalRun { command } => {
                fields.push(("command", json::s(&crate::runtime_io::redact(command))))
            }
            WorkspaceOp::GitStatus
            | WorkspaceOp::GitPush
            | WorkspaceOp::GitPull
            | WorkspaceOp::TerminalStop => {}
        }
        json::obj(fields)
    }

    /// `type` → op, or `None` when `typ` is not a workspace message or a
    /// field is malformed (`Some(None)`).
    fn parse(typ: &str, obj: &Json) -> Option<Option<WorkspaceOp>> {
        let path = |k: &str| -> Option<String> {
            json::get(obj, k)
                .and_then(json::as_str)
                .filter(|p| !p.is_empty() && fits(p, WS_PATH_MAX))
                .map(str::to_string)
        };
        let paths = || -> Option<Vec<String>> {
            let list = json::as_arr(json::get(obj, "paths")?)?;
            if list.is_empty() || list.len() > WS_PATHS_MAX {
                return None;
            }
            list.iter()
                .map(|p| {
                    json::as_str(p)
                        .filter(|p| !p.is_empty() && fits(p, WS_PATH_MAX))
                        .map(str::to_string)
                })
                .collect()
        };
        Some(match typ {
            "fs_list" => opt_str(obj, "path", WS_PATH_MAX).map(|p| WorkspaceOp::FsList {
                path: p.unwrap_or_default(),
            }),
            "fs_read" => path("path").map(|path| WorkspaceOp::FsRead { path }),
            "git_status" => Some(WorkspaceOp::GitStatus),
            "git_diff" => {
                let staged = match json::get(obj, "staged") {
                    None => Some(false),
                    Some(Json::Bool(b)) => Some(*b),
                    Some(_) => None,
                };
                opt_str(obj, "path", WS_PATH_MAX)
                    .zip(staged)
                    .map(|(path, staged)| WorkspaceOp::GitDiff {
                        path: path.filter(|p| !p.is_empty()),
                        staged,
                    })
            }
            "git_stage" => paths().map(|paths| WorkspaceOp::GitStage { paths }),
            "git_unstage" => paths().map(|paths| WorkspaceOp::GitUnstage { paths }),
            "git_commit" => json::get(obj, "message")
                .and_then(json::as_str)
                .filter(|m| !m.is_empty() && fits(m, WS_MESSAGE_MAX))
                .map(|m| WorkspaceOp::GitCommit {
                    message: m.to_string(),
                }),
            "git_push" => Some(WorkspaceOp::GitPush),
            "git_pull" => Some(WorkspaceOp::GitPull),
            // shape only; blank, NUL and line breaks are refused by terminal.rs
            "terminal_run" => json::get(obj, "command")
                .and_then(json::as_str)
                .filter(|c| !c.is_empty() && fits(c, TERMINAL_COMMAND_MAX))
                .map(|c| WorkspaceOp::TerminalRun {
                    command: c.to_string(),
                }),
            "terminal_stop" => Some(WorkspaceOp::TerminalStop),
            _ => return None,
        })
    }
}

fn is_str(v: &Json) -> Option<&str> {
    json::as_str(v)
}

fn is_num(v: &Json) -> Option<f64> {
    json::as_f64(v)
}

/// TS `s.length <= max`: UTF-16 code units, so both validators agree on any
/// text (UTF-8 bytes are never fewer, hence the fast path).
fn fits(s: &str, max: usize) -> bool {
    s.len() <= max || s.encode_utf16().count() <= max
}

/// ADR-015 optional string: absent → `Some(None)`; present but not a string
/// of at most `max` units → `None` (the whole message is malformed).
fn opt_str(obj: &Json, key: &str, max: usize) -> Option<Option<String>> {
    match json::get(obj, key) {
        None => Some(None),
        Some(v) => json::as_str(v)
            .filter(|s| fits(s, max))
            .map(|s| Some(s.to_string())),
    }
}

/// TS `isDeviceName`: 1 to 60 characters on one line, no double spaces and
/// nothing that turns the text around: `--devices` and the Windows app show it.
fn device_name(n: &str) -> bool {
    n.trim() == n
        && !n.is_empty()
        && n.encode_utf16().count() <= 60
        && !n.contains("  ")
        && !n.chars().any(|c| {
            c.is_control()
                || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}' | '\u{61c}')
        })
}

/// TS `isSeq`: absent, or a non-negative safe integer (`3.0` counts, `3.5`
/// does not), mirroring `Number.isSafeInteger`.
fn opt_seq(obj: &Json, key: &str) -> Option<Option<u64>> {
    const MAX_SAFE: i64 = 9_007_199_254_740_991;
    match json::get(obj, key) {
        None => Some(None),
        Some(Json::Int(n)) if (0..=MAX_SAFE).contains(n) => Some(Some(*n as u64)),
        Some(Json::Float(f)) if f.fract() == 0.0 && *f >= 0.0 && *f <= MAX_SAFE as f64 => {
            Some(Some(*f as u64))
        }
        Some(_) => None,
    }
}

/// ADR-015 §3.4 `answers`: absent → empty; otherwise an object of ≤ 8
/// question ids, each an array of ≤ 16 strings of ≤ 1,024 units.
fn opt_answers(obj: &Json) -> Option<Vec<(String, Vec<String>)>> {
    let Some(v) = json::get(obj, "answers") else {
        return Some(Vec::new());
    };
    let Json::Obj(pairs) = v else {
        return None;
    };
    if pairs.len() > 8 {
        return None;
    }
    pairs
        .iter()
        .map(|(id, list)| {
            let list = json::as_arr(list).filter(|l| l.len() <= 16)?;
            let answers = list
                .iter()
                .map(|a| {
                    json::as_str(a)
                        .filter(|s| fits(s, 1024))
                        .map(str::to_string)
                })
                .collect::<Option<Vec<_>>>()?;
            Some((id.clone(), answers))
        })
        .collect()
}

/// Validates an untrusted payload as a ClientMessage. Mirrors the TS
/// `isClientMessage` exactly: same field requirements, same strictness
/// (every required string must be non-empty, decisions are whitelisted).
pub fn parse_client_message(raw: &str) -> Option<ClientMsg> {
    let v = json::parse(raw).ok()?;
    let obj = match &v {
        Json::Obj(_) => &v,
        _ => return None,
    };
    let typ = is_str(json::get(obj, "type")?)?;
    // TS isStr: non-empty strings only, on every required string field
    let req = |k: &str| -> Option<String> {
        json::as_str(json::get(obj, k)?)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    match typ {
        "hello" => Some(ClientMsg::Hello {
            client_id: req("clientId")?,
            protocol: is_num(json::get(obj, "protocol")?)?,
        }),
        "ping" => Some(ClientMsg::Ping {
            command_id: req("commandId")?,
        }),
        "create_session" => Some(ClientMsg::CreateSession {
            command_id: req("commandId")?,
            agent_id: req("agentId")?,
            title: req("title")?,
            prompt: req("prompt")?,
            project: json::get(obj, "project")
                .and_then(json::as_str)
                .map(str::to_string),
            images: opt_images(obj)?,
            model: match opt_str(obj, "model", MODEL_MAX)? {
                Some(m) if !is_model_name(&m) => return None,
                m => m,
            },
        }),
        "submit_prompt" => Some(ClientMsg::SubmitPrompt {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
            // ADR-015 §3.4: 32,000 characters. Counting chars keeps the
            // companion never stricter than the phone, whose zod counts UTF-16
            // units (an emoji is 2 there, 1 here); bytes ≥ chars, hence the fast path.
            text: req("text").filter(|t| t.len() <= 32_000 || t.chars().count() <= 32_000)?,
            images: opt_images(obj)?,
            // ADR-018: absent, or a boolean
            fork: match json::get(obj, "fork") {
                None => false,
                Some(Json::Bool(b)) => *b,
                Some(_) => return None,
            },
        }),
        "set_model" => Some(ClientMsg::SetModel {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
            model: req("model").filter(|m| is_model_name(m))?,
        }),
        "rename_session" => Some(ClientMsg::RenameSession {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
            title: req("title").filter(|t| title_ok(t))?,
        }),
        "accounts_read" => Some(ClientMsg::AccountsRead {
            command_id: req("commandId")?,
            refresh: match json::get(obj, "refresh") {
                None => false,
                Some(Json::Bool(b)) => *b,
                Some(_) => return None,
            },
        }),
        "work_read" => Some(ClientMsg::WorkRead {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
            agent_id: match json::get(obj, "agentId") {
                None => None,
                Some(_) => Some(req("agentId").filter(|a| crate::session_work::is_agent_id(a))?),
            },
        }),
        "sign_in_switch" => Some(ClientMsg::SignInSwitch {
            command_id: req("commandId")?,
            agent_id: req("agentId")?,
            sign_in_id: req("signInId")?,
        }),
        "device_set" => Some(ClientMsg::DeviceSet {
            command_id: req("commandId")?,
            name: req("name").filter(|n| device_name(n))?,
        }),
        "profile_set" => Some(ClientMsg::ProfileSet {
            command_id: req("commandId")?,
            // may be empty: nobody has to say their name
            name: match json::get(obj, "name") {
                Some(Json::Str(n))
                    if n.encode_utf16().count() <= 80
                        && !n.chars().any(|c| c.is_ascii_control()) =>
                {
                    n.clone()
                }
                _ => return None,
            },
            theme: match json::get(obj, "theme") {
                None => None,
                Some(_) => Some(
                    req("theme").filter(|t| matches!(t.as_str(), "system" | "light" | "dark"))?,
                ),
            },
            picture: match json::get(obj, "picture") {
                None => None,
                Some(_) => Some(req("picture").filter(|p| {
                    p.len() <= PROFILE_PICTURE_MAX
                        && crate::base64::decode(p)
                            .is_some_and(|b| b.starts_with(&[0xff, 0xd8, 0xff]))
                })?),
            },
            at: opt_seq(obj, "at")?.map(|n| n as i64),
        }),
        "set_auto_approve" => Some(ClientMsg::SetAutoApprove {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
            on: match json::get(obj, "on") {
                Some(Json::Bool(b)) => *b,
                _ => return None,
            },
        }),
        "interrupt" => Some(ClientMsg::Interrupt {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
        }),
        "permission_decision" => {
            let decision = req("decision")?;
            // decisions are whitelisted at the trust boundary (G2: never
            // translated downstream)
            if !matches!(
                decision.as_str(),
                "approve-once" | "approve-session" | "reject"
            ) {
                return None;
            }
            Some(ClientMsg::PermissionDecision {
                command_id: req("commandId")?,
                permission_id: req("permissionId")?,
                decision,
                revision: is_num(json::get(obj, "revision")?)?,
                option_id: opt_str(obj, "optionId", 128)?,
                message: opt_str(obj, "message", 4096)?,
                answers: opt_answers(obj)?,
            })
        }
        "list_state" => Some(ClientMsg::ListState {
            command_id: req("commandId")?,
        }),
        "session_subscribe" => Some(ClientMsg::SessionSubscribe {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
            // a fresh view's epoch "" is fine: it never matches, so a snapshot follows
            epoch: opt_str(obj, "epoch", 64)?,
            after_seq: opt_seq(obj, "afterSeq")?,
        }),
        "session_unsubscribe" => Some(ClientMsg::SessionUnsubscribe {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
        }),
        "session_end" => Some(ClientMsg::SessionEnd {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
        }),
        "set_permission_mode" => {
            let mode = req("mode")?;
            // whitelist: bypassPermissions / dontAsk / auto are never
            // reachable from a phone
            if !matches!(mode.as_str(), "default" | "acceptEdits" | "plan") {
                return None;
            }
            Some(ClientMsg::SetPermissionMode {
                command_id: req("commandId")?,
                session_id: req("sessionId")?,
                mode,
            })
        }
        "mcp_auth" => {
            let flow = req("flow")?;
            if !matches!(flow.as_str(), "desktop" | "phone-callback") {
                return None;
            }
            Some(ClientMsg::McpAuth {
                command_id: req("commandId")?,
                session_id: req("sessionId")?,
                server: req("server").filter(|s| fits(s, 256))?,
                flow,
            })
        }
        // shape only; host, port, path and state are checked by the adapter (§4.7)
        "mcp_auth_callback" => Some(ClientMsg::McpAuthCallback {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
            server: req("server").filter(|s| fits(s, 256))?,
            callback_url: req("callbackUrl")
                .filter(|u| u.starts_with("http://") && fits(u, 4096))?,
        }),
        "mcp_reconnect" => Some(ClientMsg::McpReconnect {
            command_id: req("commandId")?,
            session_id: req("sessionId")?,
            server: req("server").filter(|s| fits(s, 256))?,
        }),
        "hs_hello" => Some(ClientMsg::HsHello {
            device_id: req("deviceId")?,
            cnonce: json::get(obj, "cnonce")
                .and_then(json::as_str)
                .map(str::to_string),
        }),
        "hs_proof" => Some(ClientMsg::HsProof {
            proof: req("proof")?,
        }),
        other => Some(ClientMsg::Workspace {
            op: WorkspaceOp::parse(other, obj)??,
            command_id: req("commandId")?,
            workspace_id: req("workspaceId").filter(|w| fits(w, WS_ID_MAX))?,
        }),
    }
}

/* ------------------------------------------------------------------ */
/* Server messages (serialization)                                     */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone)]
pub struct Envelope {
    pub seq: i64,
    pub event_id: String,
    pub occurred_at: i64,
}

// HelloAck and Event carry a full snapshot/entry; boxing them would churn
// every match arm for a message that is already heap-allocated on the wire.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone)]
pub enum ServerMsg {
    HelloAck {
        protocol: u32,
        server_time: i64,
        snapshot: Snapshot,
        last_seq: i64,
        /// ADR-015: protocol extensions this server understands ([`FEATURES`]).
        features: &'static [&'static str],
    },
    Pong {
        command_id: String,
    },
    Ack {
        command_id: String,
        ok: bool,
        error: Option<String>,
        duplicate: bool,
        session_id: Option<String>,
        permission_id: Option<String>,
    },
    State {
        snapshot: Snapshot,
        last_seq: i64,
    },
    Event {
        kind: EventKind,
        env: Envelope,
    },
    /// E2E handshake, server reply to `hs_hello`: fresh nonce+salt (base64) for
    /// the client to bind its proof to.
    HsChallenge {
        nonce: String,
        salt: String,
    },
    /// E2E handshake, server reply to a valid `hs_proof`: the server's own proof
    /// (base64), letting the client mutually authenticate the host.
    HsOk {
        server_proof: String,
    },
    /// E2E handshake failure (unknown/expired/revoked device, bad proof).
    HsErr {
        reason: String,
    },
    /// ADR-015: contiguous transcript ops for one session, sent only to
    /// subscribers and never journaled. Each op is serialized once when it
    /// enters the ring; `to_text` splices them verbatim.
    Transcript {
        session_id: String,
        epoch: String,
        ops: Vec<String>,
    },
    /// ADR-015: `body` holds items, truncatedBefore, turns, state and mcp.
    TranscriptSnapshot {
        session_id: String,
        epoch: String,
        seq: u64,
        body: Json,
    },
    /// ADR-016: the answer to a workspace read (fs_list, fs_read,
    /// git_status, git_diff), sent to the asking connection only, right
    /// before its ack. `result` carries `kind` and the op's fields.
    WorkspaceResult {
        command_id: String,
        workspace_id: String,
        result: Json,
    },
    /// ADR-020: a chunk of a terminal run's output (stdout and stderr
    /// merged, ANSI stripped, redacted), to the starting connection only.
    /// Never journaled.
    TerminalOutput {
        command_id: String,
        workspace_id: String,
        data: String,
    },
    /// ADR-020: the run ended, right before its `command_result`. `reason`
    /// is `exit`, `timeout` or `stopped`; `exit_code` is set for `exit`.
    TerminalExit {
        command_id: String,
        workspace_id: String,
        exit_code: Option<i64>,
        reason: &'static str,
        truncated: bool,
    },
    /// ADR-027: one entry per agent program (`account::entry`), to the asking
    /// connection only. Never journaled. `error`: why the `sign_in_switch`
    /// this answers did not happen (ADR-034).
    AccountsResult {
        command_id: String,
        accounts: Vec<Json>,
        error: Option<String>,
    },
    /// ADR-028: answers `work_read`, to the asking connection only, before
    /// its ack. `body` is `work`, or `agentId` and `transcript`.
    WorkResult {
        command_id: String,
        session_id: String,
        agent_id: Option<String>,
        body: Json,
    },
    /// ADR-029 §5: the newest name and picture, for a phone that has older
    /// ones. Only to connections that sent `profile_set` with `at`.
    Profile {
        name: String,
        picture: Option<String>,
        at: i64,
    },
}

#[derive(Debug, Clone)]
pub enum EventKind {
    HostUpdated(Host),
    AgentUpdated(Agent),
    SessionCreated(Session),
    SessionUpdated(Session),
    SessionOutput {
        session_id: String,
        lines: Vec<OutputLine>,
        progress: i64,
        status: String,
    },
    PermissionRequested(PermissionRequest),
    PermissionResolved(PermissionRequest),
    Activity(ActivityEvent),
    CommandProgress {
        command_id: String,
        state: String, // accepted | running
        session_id: Option<String>,
    },
    CommandResult {
        command_id: String,
        status: String, // completed|failed|cancelled|expired|unknown
        error: Option<String>,
        session_id: Option<String>,
        permission_id: Option<String>,
        /// `git_pull` only (security pass 2026-11-15, E1): the changed paths
        /// that are agent configuration (`.claude/`, `CLAUDE.md`, ...), which
        /// a pull may have changed under a trusted workspace. Serialized
        /// only when non-empty, so older phones see the same message.
        agent_config_changed: Vec<String>,
    },
}

impl EventKind {
    pub fn type_str(&self) -> &'static str {
        match self {
            EventKind::HostUpdated(_) => "host_updated",
            EventKind::AgentUpdated(_) => "agent_updated",
            EventKind::SessionCreated(_) => "session_created",
            EventKind::SessionUpdated(_) => "session_updated",
            EventKind::SessionOutput { .. } => "session_output",
            EventKind::PermissionRequested(_) => "permission_requested",
            EventKind::PermissionResolved(_) => "permission_resolved",
            EventKind::Activity(_) => "activity",
            EventKind::CommandProgress { .. } => "command_progress",
            EventKind::CommandResult { .. } => "command_result",
        }
    }
}

impl ServerMsg {
    pub fn ack_ok(command_id: &str, session_id: Option<&str>) -> ServerMsg {
        ServerMsg::Ack {
            command_id: command_id.to_string(),
            ok: true,
            error: None,
            duplicate: false,
            session_id: session_id.map(str::to_string),
            permission_id: None,
        }
    }

    pub fn ack_err(command_id: &str, error: &str) -> ServerMsg {
        ServerMsg::Ack {
            command_id: command_id.to_string(),
            ok: false,
            error: Some(error.to_string()),
            duplicate: false,
            session_id: None,
            permission_id: None,
        }
    }

    pub fn duplicate_of(cached: &ServerMsg) -> ServerMsg {
        match cached {
            ServerMsg::Ack {
                command_id,
                ok,
                error,
                session_id,
                permission_id,
                ..
            } => ServerMsg::Ack {
                command_id: command_id.clone(),
                ok: *ok,
                error: error.clone(),
                duplicate: true,
                session_id: session_id.clone(),
                permission_id: permission_id.clone(),
            },
            other => other.clone(),
        }
    }

    /// Serializes exactly the JSON shape the app's parseServerMessage expects.
    pub fn to_json(&self) -> Json {
        match self {
            ServerMsg::HelloAck {
                protocol,
                server_time,
                snapshot,
                last_seq,
                features,
            } => json::obj(vec![
                ("type", json::s("hello_ack")),
                ("protocol", Json::Int(*protocol as i64)),
                ("serverTime", Json::Int(*server_time)),
                ("snapshot", snapshot.to_json()),
                ("lastSeq", Json::Int(*last_seq)),
                (
                    "features",
                    Json::Arr(features.iter().map(|f| json::s(f)).collect()),
                ),
            ]),
            ServerMsg::Pong { command_id } => json::obj(vec![
                ("type", json::s("pong")),
                ("commandId", json::s(command_id)),
            ]),
            ServerMsg::Ack {
                command_id,
                ok,
                error,
                duplicate,
                session_id,
                permission_id,
            } => {
                let mut fields = vec![
                    ("type", json::s("ack")),
                    ("commandId", json::s(command_id)),
                    ("ok", Json::Bool(*ok)),
                ];
                if let Some(e) = error {
                    fields.push(("error", json::s(e)));
                }
                if *duplicate {
                    fields.push(("duplicate", Json::Bool(true)));
                }
                if let Some(s) = session_id {
                    fields.push(("sessionId", json::s(s)));
                }
                if let Some(p) = permission_id {
                    fields.push(("permissionId", json::s(p)));
                }
                json::obj(fields)
            }
            ServerMsg::State { snapshot, last_seq } => json::obj(vec![
                ("type", json::s("state")),
                ("snapshot", snapshot.to_json()),
                ("lastSeq", Json::Int(*last_seq)),
            ]),
            ServerMsg::Event { kind, env } => {
                let mut fields = vec![
                    ("type", json::s(kind.type_str())),
                    ("seq", Json::Int(env.seq)),
                    ("eventId", json::s(&env.event_id)),
                    ("occurredAt", Json::Int(env.occurred_at)),
                ];
                match kind {
                    EventKind::HostUpdated(h) => fields.push(("host", h.to_json())),
                    EventKind::AgentUpdated(a) => fields.push(("agent", a.to_json())),
                    EventKind::SessionCreated(s) | EventKind::SessionUpdated(s) => {
                        fields.push(("session", s.to_json()))
                    }
                    EventKind::SessionOutput {
                        session_id,
                        lines,
                        progress,
                        status,
                    } => {
                        fields.push(("sessionId", json::s(session_id)));
                        fields.push((
                            "lines",
                            Json::Arr(lines.iter().map(|l| l.to_json()).collect()),
                        ));
                        fields.push(("progress", Json::Int(*progress)));
                        fields.push(("status", json::s(status)));
                    }
                    EventKind::PermissionRequested(p) | EventKind::PermissionResolved(p) => {
                        fields.push(("permission", p.to_json()))
                    }
                    EventKind::Activity(e) => fields.push(("event", e.to_json())),
                    EventKind::CommandProgress {
                        command_id,
                        state,
                        session_id,
                    } => {
                        fields.push(("commandId", json::s(command_id)));
                        fields.push(("state", json::s(state)));
                        if let Some(s) = session_id {
                            fields.push(("sessionId", json::s(s)));
                        }
                    }
                    EventKind::CommandResult {
                        command_id,
                        status,
                        error,
                        session_id,
                        permission_id,
                        agent_config_changed,
                    } => {
                        fields.push(("commandId", json::s(command_id)));
                        fields.push(("status", json::s(status)));
                        if !agent_config_changed.is_empty() {
                            fields.push((
                                "agentConfigChanged",
                                Json::Arr(
                                    agent_config_changed.iter().map(|p| json::s(p)).collect(),
                                ),
                            ));
                        }
                        if let Some(e) = error {
                            fields.push(("error", json::s(e)));
                        }
                        if let Some(s) = session_id {
                            fields.push(("sessionId", json::s(s)));
                        }
                        if let Some(p) = permission_id {
                            fields.push(("permissionId", json::s(p)));
                        }
                    }
                }
                json::obj(fields)
            }
            ServerMsg::HsChallenge { nonce, salt } => json::obj(vec![
                ("type", json::s("hs_challenge")),
                ("nonce", json::s(nonce)),
                ("salt", json::s(salt)),
            ]),
            ServerMsg::HsOk { server_proof } => json::obj(vec![
                ("type", json::s("hs_ok")),
                ("serverProof", json::s(server_proof)),
            ]),
            ServerMsg::HsErr { reason } => json::obj(vec![
                ("type", json::s("hs_err")),
                ("reason", json::s(reason)),
            ]),
            // the ops are already text: re-parse only here (tests, benches)
            ServerMsg::Transcript { .. } => json::parse(&self.to_text()).unwrap_or(Json::Null),
            ServerMsg::TranscriptSnapshot {
                session_id,
                epoch,
                seq,
                body,
            } => {
                let mut fields = vec![
                    ("type".to_string(), json::s("transcript_snapshot")),
                    ("sessionId".to_string(), json::s(session_id)),
                    ("epoch".to_string(), json::s(epoch)),
                    ("seq".to_string(), Json::Int(*seq as i64)),
                ];
                if let Json::Obj(pairs) = body {
                    fields.extend(pairs.iter().cloned());
                }
                Json::Obj(fields)
            }
            ServerMsg::WorkspaceResult {
                command_id,
                workspace_id,
                result,
            } => json::obj(vec![
                ("type", json::s("workspace_result")),
                ("commandId", json::s(command_id)),
                ("workspaceId", json::s(workspace_id)),
                ("result", result.clone()),
            ]),
            ServerMsg::TerminalOutput {
                command_id,
                workspace_id,
                data,
            } => json::obj(vec![
                ("type", json::s("terminal_output")),
                ("commandId", json::s(command_id)),
                ("workspaceId", json::s(workspace_id)),
                ("data", json::s(data)),
            ]),
            ServerMsg::TerminalExit {
                command_id,
                workspace_id,
                exit_code,
                reason,
                truncated,
            } => json::obj(vec![
                ("type", json::s("terminal_exit")),
                ("commandId", json::s(command_id)),
                ("workspaceId", json::s(workspace_id)),
                ("exitCode", exit_code.map_or(Json::Null, Json::Int)),
                ("reason", json::s(reason)),
                ("truncated", Json::Bool(*truncated)),
            ]),
            ServerMsg::AccountsResult {
                command_id,
                accounts,
                error,
            } => {
                let mut f = vec![
                    ("type", json::s("accounts_result")),
                    ("commandId", json::s(command_id)),
                    ("accounts", Json::Arr(accounts.clone())),
                ];
                if let Some(e) = error {
                    f.push(("error", json::s(e)));
                }
                json::obj(f)
            }
            ServerMsg::WorkResult {
                command_id,
                session_id,
                agent_id,
                body,
            } => {
                let mut f = vec![
                    ("type", json::s("work_result")),
                    ("commandId", json::s(command_id)),
                    ("sessionId", json::s(session_id)),
                ];
                match agent_id {
                    Some(id) => {
                        f.push(("agentId", json::s(id)));
                        f.push(("transcript", body.clone()));
                    }
                    None => f.push(("work", body.clone())),
                }
                json::obj(f)
            }
            ServerMsg::Profile { name, picture, at } => {
                let mut f = vec![
                    ("type", json::s("profile")),
                    ("name", json::s(name)),
                    ("at", Json::Int(*at)),
                ];
                if let Some(p) = picture {
                    f.push(("picture", json::s(p)));
                }
                json::obj(f)
            }
        }
    }

    pub fn to_text(&self) -> String {
        match self {
            // splice the pre-serialized ops: a fan-out never re-encodes them
            ServerMsg::Transcript {
                session_id,
                epoch,
                ops,
            } => {
                let mut out = String::from("{\"type\":\"transcript\",\"sessionId\":");
                json::write_str(&mut out, session_id);
                out.push_str(",\"epoch\":");
                json::write_str(&mut out, epoch);
                out.push_str(",\"ops\":[");
                out.push_str(&ops.join(","));
                out.push_str("]}");
                out
            }
            _ => json::stringify(&self.to_json()),
        }
    }
}

/* ------------------------------------------------------------------ */
/* Permission decision authority (port of @chernobyl/domain)           */
/* ------------------------------------------------------------------ */

#[derive(Debug, PartialEq)]
pub enum DecisionError {
    IncompleteMetadata,
    NotPending,
    Expired,
    StaleRevision,
    UnsupportedDecision,
}

impl DecisionError {
    pub fn message(&self) -> &'static str {
        match self {
            DecisionError::IncompleteMetadata => "permission request metadata is incomplete",
            DecisionError::NotPending => "request is no longer pending",
            DecisionError::Expired => "request expired before a decision was made",
            DecisionError::StaleRevision => "request changed — review it again",
            DecisionError::UnsupportedDecision => "decision is not supported by this runtime",
        }
    }
}

/// The single fail-closed authority (PRD §13, G2). Pure: never mutates.
///
/// ADR-015 options: an explicit `option_id` must name one of the request's
/// options in the bucket sent (a persistent one included: the phone showed
/// its rule). Without one, the decision must be supported and, on a request
/// with options, selects the first non-persistent option of its bucket, so a
/// legacy decision never lands on a persistent rule. A `message` needs a
/// selected option that takes one, or a plain reject when there are no
/// options; `answers` need a `question` detail they fit. All of these refuse
/// as unsupported. Returns the selected option (None for a request without
/// options) for the adapter that writes the native answer.
pub fn evaluate_permission_decision<'a>(
    request: &'a PermissionRequest,
    decision: &str,
    option_id: Option<&str>,
    message: Option<&str>,
    answers: &[(String, Vec<String>)],
    revision: f64,
    now: i64,
) -> Result<Option<&'a PermissionOption>, DecisionError> {
    if request.native_request_id.is_empty() || request.supported_decisions.is_empty() {
        return Err(DecisionError::IncompleteMetadata);
    }
    if request.status != "pending" {
        return Err(DecisionError::NotPending);
    }
    if now >= request.expires_at {
        return Err(DecisionError::Expired);
    }
    if revision != request.revision as f64 {
        return Err(DecisionError::StaleRevision);
    }
    let option = match option_id {
        Some(id) => request
            .options
            .iter()
            .find(|o| o.id == id && o.decision == decision),
        None if !request.supported_decisions.iter().any(|d| d == decision) => {
            return Err(DecisionError::UnsupportedDecision);
        }
        None => legacy_option(&request.options, decision),
    };
    // an explicit option must exist; a request with options must select one
    if option.is_none() && (option_id.is_some() || !request.options.is_empty()) {
        return Err(DecisionError::UnsupportedDecision);
    }
    if message.is_some() && !option.map_or(decision == "reject", |o| o.takes_message) {
        return Err(DecisionError::UnsupportedDecision);
    }
    if !answers.is_empty() && !answers_fit(request.detail.as_ref(), answers) {
        return Err(DecisionError::UnsupportedDecision);
    }
    Ok(option)
}

/// ADR-015: the `supportedDecisions` of a request with options, exactly the
/// buckets a legacy decision can select, so an old phone never shows a
/// button that maps to a persistent rule.
pub fn legacy_decisions(options: &[PermissionOption]) -> Vec<String> {
    ["approve-once", "approve-session", "reject"]
        .into_iter()
        .filter(|d| legacy_option(options, d).is_some())
        .map(str::to_string)
        .collect()
}

/// The option a legacy (option-unaware) decision selects: the first
/// non-persistent one of its bucket. `takes_message` does not disqualify
/// it, because the message is optional.
fn legacy_option<'a>(
    options: &'a [PermissionOption],
    decision: &str,
) -> Option<&'a PermissionOption> {
    options
        .iter()
        .find(|o| o.decision == decision && o.scope != "persistent")
}

/// `answers` fit a `question` detail: known question ids, at most one answer
/// unless `multiSelect`, labels from that question's options unless
/// `allowFreeText`.
fn answers_fit(detail: Option<&Json>, answers: &[(String, Vec<String>)]) -> bool {
    let questions = detail
        .filter(|d| json::get_str(d, "kind") == Some("question"))
        .and_then(|d| json::get(d, "questions"))
        .and_then(json::as_arr)
        .unwrap_or_default();
    answers.iter().all(|(id, labels)| {
        questions
            .iter()
            .find(|q| json::get_str(q, "id") == Some(id.as_str()))
            .is_some_and(|q| {
                let offered = |label: &String| {
                    json::get(q, "options")
                        .and_then(json::as_arr)
                        .is_some_and(|os| {
                            os.iter()
                                .any(|o| json::get_str(o, "label") == Some(label.as_str()))
                        })
                };
                (labels.len() <= 1 || json::get_bool(q, "multiSelect") == Some(true))
                    && (json::get_bool(q, "allowFreeText") == Some(true)
                        || labels.iter().all(offered))
            })
    })
}

/* ------------------------------------------------------------------ */
/* Tests — mirror the TS validator + domain tests                      */
/* ------------------------------------------------------------------ */

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_id_shape() {
        let id = next_id("cmd");
        assert!(id.starts_with("cmd_"));
        assert!(id.len() > 4);
    }

    #[test]
    fn accepts_valid_client_messages() {
        assert!(
            parse_client_message(r#"{"type":"hello","clientId":"app_1","protocol":2}"#).is_some()
        );
        assert!(parse_client_message(r#"{"type":"ping","commandId":"c1"}"#).is_some());
        assert!(
            parse_client_message(r#"{"type":"create_session","commandId":"c1","agentId":"a1","title":"t","prompt":"p"}"#)
                .is_some()
        );
        assert!(
            parse_client_message(
                r#"{"type":"submit_prompt","commandId":"c1","sessionId":"s1","text":"hi"}"#
            )
            .is_some()
        );
        assert!(
            parse_client_message(r#"{"type":"interrupt","commandId":"c1","sessionId":"s1"}"#)
                .is_some()
        );
        assert!(
            parse_client_message(
                r#"{"type":"permission_decision","commandId":"c1","permissionId":"p1","decision":"approve-once","revision":1}"#
            )
            .is_some()
        );
        assert!(parse_client_message(r#"{"type":"list_state","commandId":"c1"}"#).is_some());
        // optional project field
        assert!(
            parse_client_message(
                r#"{"type":"create_session","commandId":"c","agentId":"a","title":"t","prompt":"p","project":"x"}"#
            )
            .is_some()
        );
    }

    #[test]
    fn rejects_malformed_client_messages() {
        // unknown type
        assert!(parse_client_message(r#"{"type":"evil"}"#).is_none());
        // missing fields
        assert!(parse_client_message(r#"{"type":"hello","clientId":"c"}"#).is_none());
        assert!(parse_client_message(r#"{"type":"ping"}"#).is_none());
        assert!(
            parse_client_message(
                r#"{"type":"create_session","commandId":"c","agentId":"a","title":"t"}"#
            )
            .is_none()
        );
        // empty strings rejected (TS isStr requires length > 0)
        assert!(
            parse_client_message(r#"{"type":"interrupt","commandId":"","sessionId":"s"}"#)
                .is_none()
        );
        // non-string commandId
        assert!(parse_client_message(r#"{"type":"ping","commandId":7}"#).is_none());
        // bad decision value
        assert!(parse_client_message(
            r#"{"type":"permission_decision","commandId":"c","permissionId":"p","decision":"yes","revision":1}"#
        )
        .is_none());
        // missing revision (v2 shape enforcement)
        assert!(parse_client_message(
            r#"{"type":"permission_decision","commandId":"c","permissionId":"p","decision":"reject"}"#
        )
        .is_none());
        // non-object
        assert!(parse_client_message("[1,2]").is_none());
        assert!(parse_client_message("null").is_none());
    }

    #[test]
    fn rejects_set_permission_mode_with_unauthorized_modes() {
        for mode in [
            "bypassPermissions",
            "dontAsk",
            "auto",
            "admin",
            "",
            "unknown",
        ] {
            let msg = format!(
                r#"{{"type":"set_permission_mode","commandId":"c1","sessionId":"s1","mode":"{mode}"}}"#
            );
            assert!(
                parse_client_message(&msg).is_none(),
                "mode {mode} must be rejected"
            );
        }
        for valid in ["default", "acceptEdits", "plan"] {
            let msg = format!(
                r#"{{"type":"set_permission_mode","commandId":"c1","sessionId":"s1","mode":"{valid}"}}"#
            );
            assert!(
                parse_client_message(&msg).is_some(),
                "valid mode {valid} must be accepted"
            );
        }
    }

    #[test]
    fn rejects_mcp_auth_with_unsupported_flow() {
        for flow in ["oauth", "browser", "password", "token"] {
            let msg = format!(
                r#"{{"type":"mcp_auth","commandId":"c1","sessionId":"s1","server":"srv","flow":"{flow}"}}"#
            );
            assert!(
                parse_client_message(&msg).is_none(),
                "flow {flow} must be rejected"
            );
        }
        for valid in ["desktop", "phone-callback"] {
            let msg = format!(
                r#"{{"type":"mcp_auth","commandId":"c1","sessionId":"s1","server":"srv","flow":"{valid}"}}"#
            );
            assert!(
                parse_client_message(&msg).is_some(),
                "valid flow {valid} must be accepted"
            );
        }
    }

    #[test]
    fn rejects_mcp_auth_callback_with_non_http_or_oversize_url() {
        // must start with http://
        assert!(parse_client_message(
            r#"{"type":"mcp_auth_callback","commandId":"c1","sessionId":"s1","server":"srv","callbackUrl":"https://localhost:8080/cb"}"#
        ).is_none());
        assert!(parse_client_message(
            r#"{"type":"mcp_auth_callback","commandId":"c1","sessionId":"s1","server":"srv","callbackUrl":"javascript:alert(1)"}"#
        ).is_none());

        // oversize URL > 4096 bytes
        let long_path = "a".repeat(4100);
        let msg = format!(
            r#"{{"type":"mcp_auth_callback","commandId":"c1","sessionId":"s1","server":"srv","callbackUrl":"http://localhost/{long_path}"}}"#
        );
        assert!(parse_client_message(&msg).is_none());
    }

    #[test]
    fn rejects_submit_prompt_exceeding_character_limit() {
        let text_ok = "a".repeat(32_000);
        let msg_ok = format!(
            r#"{{"type":"submit_prompt","commandId":"c1","sessionId":"s1","text":"{text_ok}"}}"#
        );
        assert!(parse_client_message(&msg_ok).is_some());

        let text_over = "a".repeat(32_001);
        let msg_over = format!(
            r#"{{"type":"submit_prompt","commandId":"c1","sessionId":"s1","text":"{text_over}"}}"#
        );
        assert!(parse_client_message(&msg_over).is_none());
    }

    #[test]
    fn rejects_permission_decision_with_oversize_option_id_or_message() {
        let long_opt = "x".repeat(129);
        let msg_opt = format!(
            r#"{{"type":"permission_decision","commandId":"c1","permissionId":"p1","decision":"approve-once","revision":1,"optionId":"{long_opt}"}}"#
        );
        assert!(parse_client_message(&msg_opt).is_none());

        let long_msg = "x".repeat(4097);
        let msg_text = format!(
            r#"{{"type":"permission_decision","commandId":"c1","permissionId":"p1","decision":"reject","revision":1,"message":"{long_msg}"}}"#
        );
        assert!(parse_client_message(&msg_text).is_none());
    }

    #[test]
    fn rejects_session_subscribe_with_oversize_epoch() {
        let long_epoch = "e".repeat(65);
        let msg = format!(
            r#"{{"type":"session_subscribe","commandId":"c1","sessionId":"s1","epoch":"{long_epoch}"}}"#
        );
        assert!(parse_client_message(&msg).is_none());
    }

    #[test]
    fn rejects_mcp_server_names_exceeding_length_cap() {
        let long_server = "s".repeat(257);
        let msg = format!(
            r#"{{"type":"mcp_reconnect","commandId":"c1","sessionId":"s1","server":"{long_server}"}}"#
        );
        assert!(parse_client_message(&msg).is_none());
    }

    #[test]
    fn rejects_hs_hello_and_proof_with_missing_fields() {
        assert!(parse_client_message(r#"{"type":"hs_hello"}"#).is_none());
        assert!(parse_client_message(r#"{"type":"hs_hello","deviceId":""}"#).is_none());
        assert!(parse_client_message(r#"{"type":"hs_proof"}"#).is_none());
        assert!(parse_client_message(r#"{"type":"hs_proof","proof":""}"#).is_none());
    }

    #[test]
    fn hello_ack_serialization_shape() {
        let msg = ServerMsg::HelloAck {
            protocol: PROTOCOL_VERSION,
            server_time: 123,
            snapshot: Snapshot::default(),
            last_seq: 7,
            features: FEATURES,
        };
        let text = msg.to_text();
        let v: Json = json::parse(&text).unwrap();
        assert_eq!(json::get(&v, "type").unwrap(), &json::s("hello_ack"));
        assert_eq!(json::get(&v, "protocol").unwrap(), &Json::Int(2));
        assert_eq!(json::get(&v, "lastSeq").unwrap(), &Json::Int(7));
        let snap = json::get(&v, "snapshot").unwrap();
        assert!(json::get(snap, "hosts").is_some());
        assert!(json::get(snap, "permissions").is_some());
    }

    #[test]
    fn ack_duplicate_shape() {
        let cached = ServerMsg::ack_ok("c1", Some("s9"));
        let dup = ServerMsg::duplicate_of(&cached);
        let v = json::parse(&dup.to_text()).unwrap();
        assert_eq!(json::get(&v, "duplicate").unwrap(), &Json::Bool(true));
        assert_eq!(json::get(&v, "ok").unwrap(), &Json::Bool(true));
        assert_eq!(json::get(&v, "sessionId").unwrap(), &json::s("s9"));
    }

    /// Security pass 2026-11-15 (E1): a pull's `command_result` names the agent
    /// config it changed, and carries no extra field when it changed none.
    #[test]
    fn command_result_lists_changed_agent_config_only_when_there_is_some() {
        let result = |changed: Vec<String>| ServerMsg::Event {
            kind: EventKind::CommandResult {
                command_id: "c1".into(),
                status: "completed".into(),
                error: None,
                session_id: None,
                permission_id: None,
                agent_config_changed: changed,
            },
            env: Envelope {
                seq: 1,
                event_id: "evt_x".into(),
                occurred_at: 1,
            },
        };
        let v = json::parse(
            &result(vec![".claude/settings.json".into(), "CLAUDE.md".into()]).to_text(),
        )
        .unwrap();
        let listed: Vec<&str> = json::get(&v, "agentConfigChanged")
            .and_then(json::as_arr)
            .unwrap()
            .iter()
            .filter_map(json::as_str)
            .collect();
        assert_eq!(listed, [".claude/settings.json", "CLAUDE.md"]);
        let v = json::parse(&result(vec![]).to_text()).unwrap();
        assert!(json::get(&v, "agentConfigChanged").is_none(), "old shape");
    }

    #[test]
    fn envelope_stamped_events_serialize() {
        let msg = ServerMsg::Event {
            kind: EventKind::CommandProgress {
                command_id: "c1".into(),
                state: "accepted".into(),
                session_id: Some("s1".into()),
            },
            env: Envelope {
                seq: 5,
                event_id: "evt_x".into(),
                occurred_at: 1000,
            },
        };
        let v = json::parse(&msg.to_text()).unwrap();
        assert_eq!(json::get(&v, "seq").unwrap(), &Json::Int(5));
        assert_eq!(json::get(&v, "eventId").unwrap(), &json::s("evt_x"));
        assert_eq!(json::get(&v, "occurredAt").unwrap(), &Json::Int(1000));
        assert_eq!(json::get(&v, "state").unwrap(), &json::s("accepted"));
    }

    fn sample_permission() -> PermissionRequest {
        PermissionRequest {
            id: "p1".into(),
            native_request_id: "p1".into(),
            session_id: "s1".into(),
            agent_id: "a1".into(),
            host_id: "h1".into(),
            action: "shell".into(),
            title: "Run shell command".into(),
            command: "npm install".into(),
            args: vec![],
            directory: None,
            risk: "medium".into(),
            status: "pending".into(),
            supported_decisions: vec![
                "approve-once".into(),
                "approve-session".into(),
                "reject".into(),
            ],
            revision: 1,
            fingerprint: None,
            requested_at: 0,
            expires_at: 10_000,
            context: String::new(),
            decided_at: None,
            decision: None,
            from_pc: false,
            decided_by: None,
            tool_item_id: None,
            options: vec![],
            detail: None,
        }
    }

    #[test]
    fn permission_decision_authority_fail_closed() {
        let base = sample_permission();
        let eval = |p: &PermissionRequest, decision: &str, revision: f64, now: i64| {
            evaluate_permission_decision(p, decision, None, None, &[], revision, now).map(|_| ())
        };
        // ok path
        assert_eq!(eval(&base, "approve-once", 1.0, 5_000), Ok(()));
        // incomplete metadata
        let mut missing = base.clone();
        missing.native_request_id = String::new();
        assert_eq!(
            eval(&missing, "reject", 1.0, 5_000),
            Err(DecisionError::IncompleteMetadata)
        );
        let mut no_decisions = base.clone();
        no_decisions.supported_decisions.clear();
        assert_eq!(
            eval(&no_decisions, "reject", 1.0, 5_000),
            Err(DecisionError::IncompleteMetadata)
        );
        // not pending
        let mut resolved = base.clone();
        resolved.status = "approved".into();
        assert_eq!(
            eval(&resolved, "reject", 1.0, 5_000),
            Err(DecisionError::NotPending)
        );
        // expired
        assert_eq!(
            eval(&base, "reject", 1.0, 10_000),
            Err(DecisionError::Expired)
        );
        // stale revision
        assert_eq!(
            eval(&base, "reject", 3.0, 5_000),
            Err(DecisionError::StaleRevision)
        );
        // unsupported decision
        let mut limited = base.clone();
        limited.supported_decisions = vec!["reject".into()];
        assert_eq!(
            eval(&limited, "approve-once", 1.0, 5_000),
            Err(DecisionError::UnsupportedDecision)
        );
    }

    fn opt(id: &str, decision: &str, scope: &'static str) -> PermissionOption {
        PermissionOption {
            id: id.into(),
            decision: decision.into(),
            label: id.into(),
            rule: None,
            scope,
            destination: None,
            takes_message: false,
            stops_turn: false,
        }
    }

    /// Codex-shaped options: a persistent amendment sits before the
    /// session grant, and the plain deny takes a message.
    fn with_options() -> PermissionRequest {
        let mut p = sample_permission();
        p.options = vec![
            opt("accept", "approve-once", "once"),
            opt("amend", "approve-session", "persistent"),
            opt("session", "approve-session", "session"),
            PermissionOption {
                takes_message: true,
                ..opt("decline", "reject", "once")
            },
            opt("cancel", "reject", "once"),
        ];
        p.supported_decisions = legacy_decisions(&p.options);
        p
    }

    /// The id of the option a decision selects (None: no options).
    fn pick<'a>(
        p: &'a PermissionRequest,
        decision: &str,
        option_id: Option<&str>,
        message: Option<&str>,
    ) -> Result<Option<&'a str>, DecisionError> {
        evaluate_permission_decision(p, decision, option_id, message, &[], 1.0, 5_000)
            .map(|o| o.map(|o| o.id.as_str()))
    }

    #[test]
    fn option_decision_must_match_its_bucket() {
        let p = with_options();
        assert_eq!(
            pick(&p, "approve-once", Some("accept"), None),
            Ok(Some("accept"))
        );
        // an explicit persistent grant is fine, even outside the legacy buckets
        let mut no_session = with_options();
        no_session.options.retain(|o| o.id != "session");
        no_session.supported_decisions = legacy_decisions(&no_session.options);
        assert_eq!(no_session.supported_decisions, ["approve-once", "reject"]);
        assert_eq!(
            pick(&no_session, "approve-session", Some("amend"), None),
            Ok(Some("amend"))
        );
        // the option's bucket must equal the decision sent
        for (decision, id) in [
            ("approve-once", "decline"),
            ("reject", "amend"),
            ("approve-session", "accept"),
        ] {
            assert_eq!(
                pick(&p, decision, Some(id), None),
                Err(DecisionError::UnsupportedDecision),
                "{decision} via {id}"
            );
        }
    }

    #[test]
    fn unknown_option_is_unsupported() {
        assert_eq!(
            pick(&with_options(), "approve-once", Some("nope"), None),
            Err(DecisionError::UnsupportedDecision)
        );
        // a request without options has no option to name
        assert_eq!(
            pick(&sample_permission(), "approve-once", Some("accept"), None),
            Err(DecisionError::UnsupportedDecision)
        );
    }

    #[test]
    fn legacy_decision_never_selects_a_persistent_option() {
        let mut p = with_options();
        // the first NON-persistent option of the bucket, skipping the amendment
        assert_eq!(pick(&p, "approve-session", None, None), Ok(Some("session")));
        assert_eq!(pick(&p, "approve-once", None, None), Ok(Some("accept")));
        // takesMessage does not disqualify: the message is optional
        assert_eq!(pick(&p, "reject", None, None), Ok(Some("decline")));
        // only a persistent grant left: refused even when the record still
        // (wrongly) lists approve-session as supported
        p.options.retain(|o| o.id != "session");
        assert!(p.supported_decisions.iter().any(|d| d == "approve-session"));
        assert_eq!(
            pick(&p, "approve-session", None, None),
            Err(DecisionError::UnsupportedDecision)
        );
        // requests without options behave exactly as before
        assert_eq!(
            pick(&sample_permission(), "approve-session", None, None),
            Ok(None)
        );
    }

    #[test]
    fn message_needs_an_option_that_takes_one_or_a_plain_reject() {
        let p = with_options();
        assert_eq!(
            pick(&p, "reject", Some("decline"), Some("use staging")),
            Ok(Some("decline"))
        );
        // the legacy reject selects `decline`, which takes the message
        assert_eq!(pick(&p, "reject", None, Some("why")), Ok(Some("decline")));
        for (decision, id) in [("reject", Some("cancel")), ("approve-once", None)] {
            assert_eq!(
                pick(&p, decision, id, Some("why")),
                Err(DecisionError::UnsupportedDecision),
                "{decision} {id:?}"
            );
        }
        // without options: a reject may carry a message, an approval may not
        let plain = sample_permission();
        assert_eq!(pick(&plain, "reject", None, Some("no")), Ok(None));
        assert_eq!(
            pick(&plain, "approve-once", None, Some("ok")),
            Err(DecisionError::UnsupportedDecision)
        );
    }

    #[test]
    fn answers_must_fit_the_question_detail() {
        let mut p = sample_permission();
        p.detail = Some(
            json::parse(
                r#"{"kind":"question","questions":[
                    {"id":"q1","text":"DB?","options":[{"label":"Postgres"},{"label":"SQLite"}],"multiSelect":false,"allowFreeText":false},
                    {"id":"q2","text":"Checks?","options":[{"label":"Unit tests"},{"label":"Lint"}],"multiSelect":true,"allowFreeText":true}]}"#,
            )
            .unwrap(),
        );
        fn answer(pairs: &[(&str, &[&str])]) -> Vec<(String, Vec<String>)> {
            pairs
                .iter()
                .map(|(id, a)| (id.to_string(), a.iter().map(|s| s.to_string()).collect()))
                .collect()
        }
        let eval = |p: &PermissionRequest, answers: &[(String, Vec<String>)]| {
            evaluate_permission_decision(p, "approve-once", None, None, answers, 1.0, 5_000)
                .map(|_| ())
        };
        let ok = answer(&[
            ("q1", &["Postgres"]),
            ("q2", &["Unit tests", "Lint", "e2e too"]),
        ]);
        assert_eq!(eval(&p, &ok), Ok(()));
        for bad in [
            answer(&[("q3", &["Postgres"])]),           // unknown question id
            answer(&[("q1", &["MySQL"])]),              // not an option, no free text
            answer(&[("q1", &["Postgres", "SQLite"])]), // one answer unless multiSelect
        ] {
            assert_eq!(
                eval(&p, &bad),
                Err(DecisionError::UnsupportedDecision),
                "{bad:?}"
            );
        }
        // answers only for a question detail
        let shell = sample_permission();
        assert_eq!(eval(&shell, &ok), Err(DecisionError::UnsupportedDecision));
        p.detail = Some(json::parse(r#"{"kind":"shell","command":"ls"}"#).unwrap());
        assert_eq!(eval(&p, &ok), Err(DecisionError::UnsupportedDecision));
        assert_eq!(eval(&p, &[]), Ok(()));
    }

    #[test]
    fn entity_serialization_round_trips() {
        let h = Host {
            id: "h1".into(),
            name: "n".into(),
            kind: "local".into(),
            platform: "win".into(),
            address: "127.0.0.1".into(),
            status: "connected".into(),
            last_seen_at: 42,
            simulated: false,
        };
        let text = json::stringify(&h.to_json());
        let v = json::parse(&text).unwrap();
        assert_eq!(json::get(&v, "lastSeenAt").unwrap(), &Json::Int(42));
    }

    #[test]
    fn simulated_key_is_serialized_only_when_true() {
        // real-adapter entities (simulated: false) keep today's exact bytes
        let mut h = Host {
            id: "h1".into(),
            name: "n".into(),
            kind: "local".into(),
            platform: "win".into(),
            address: "127.0.0.1".into(),
            status: "connected".into(),
            last_seen_at: 42,
            simulated: false,
        };
        let mut a = Agent {
            id: "build".into(),
            host_id: "oc-1".into(),
            kind: "opencode".into(),
            name: "build".into(),
            state: "online".into(),
            capabilities: vec![],
            accepts_new_session: true,
            simulated: false,
            live: None,
        };
        assert!(!json::stringify(&h.to_json()).contains("simulated"));
        assert!(!json::stringify(&a.to_json()).contains("simulated"));
        h.simulated = true;
        a.simulated = true;
        assert!(json::stringify(&h.to_json()).ends_with(",\"simulated\":true}"));
        assert!(json::stringify(&a.to_json()).ends_with(",\"simulated\":true}"));
    }

    #[test]
    fn hostile_json_at_the_trust_boundary_is_none_not_a_panic() {
        let bomb = format!("{}{}", "[".repeat(64), "]".repeat(64));
        assert!(parse_client_message(&bomb).is_none());
        // duplicate keys
        assert!(
            parse_client_message(r#"{"type":"ping","commandId":"a","commandId":"b"}"#).is_none()
        );
        // raw control char inside a string
        assert!(parse_client_message("{\"type\":\"ping\",\"commandId\":\"\u{1}\"}").is_none());
        // lone surrogate escape
        assert!(parse_client_message(r#"{"type":"ping","commandId":"\ud800"}"#).is_none());
        // trailing garbage after a valid value
        assert!(parse_client_message("{\"type\":\"ping\",\"commandId\":\"c\"} x").is_none());
        // truncated document
        assert!(parse_client_message(r#"{"type":"ping","commandId":"c"#).is_none());
        // non-object JSON scalars
        assert!(parse_client_message("123").is_none());
        assert!(parse_client_message("\"str\"").is_none());
        assert!(parse_client_message("true").is_none());
        // type must be a non-empty string
        assert!(parse_client_message(r#"{"type":7}"#).is_none());
        assert!(parse_client_message(r#"{"type":""}"#).is_none());
        // ADR-015: bad afterSeq (2^53 is past Number.isSafeInteger)
        for seq in ["-1", "1.5", "1e999", "\"3\"", "null", "9007199254740992"] {
            let msg = format!(
                r#"{{"type":"session_subscribe","commandId":"c","sessionId":"s","afterSeq":{seq}}}"#
            );
            assert!(parse_client_message(&msg).is_none(), "afterSeq {seq}");
        }
        // ADR-015: oversize answers (9 ids, 17 answers, a 1,025-unit answer)
        let decision = |answers: String| {
            format!(
                r#"{{"type":"permission_decision","commandId":"c","permissionId":"p","decision":"approve-once","revision":1,"answers":{answers}}}"#
            )
        };
        let nine: Vec<String> = (0..9).map(|i| format!(r#""q{i}":["a"]"#)).collect();
        for answers in [
            format!("{{{}}}", nine.join(",")),
            format!(r#"{{"q":[{}]}}"#, vec![r#""a""#; 17].join(",")),
            format!(r#"{{"q":["{}"]}}"#, "x".repeat(1025)),
        ] {
            assert!(parse_client_message(&decision(answers)).is_none());
        }
        // ADR-015: a phone can never select a permission-bypassing mode
        for mode in ["bypassPermissions", "dontAsk", "auto", "Default", ""] {
            let msg = format!(
                r#"{{"type":"set_permission_mode","commandId":"c","sessionId":"s","mode":"{mode}"}}"#
            );
            assert!(parse_client_message(&msg).is_none(), "mode {mode}");
        }
    }

    #[test]
    fn protocol_number_field_follows_is_num_boundaries() {
        // is_num = finite number: ints and finite floats parse; strings,
        // non-finite exponents, and missing values are None. Version
        // mismatch itself is rejected later by the server's version gate.
        let hello =
            |proto: &str| format!(r#"{{"type":"hello","clientId":"c","protocol":{proto}}}"#);
        assert!(parse_client_message(&hello("2")).is_some());
        assert!(parse_client_message(&hello("2.5")).is_some());
        assert!(parse_client_message(&hello("-1")).is_some());
        assert!(parse_client_message(&hello("1e999")).is_none()); // → inf → filtered
        assert!(parse_client_message(&hello("\"2\"")).is_none()); // string is not a number
    }

    #[test]
    fn known_good_message_is_stable_across_hostile_input() {
        // determinism of a stateless parser: the same valid message parses
        // identically before and after a hostile corpus (a purity check, not
        // a claim about recovering from internal state corruption)
        let good = r#"{"type":"interrupt","commandId":"c1","sessionId":"s1"}"#;
        let before = parse_client_message(good);
        assert!(before.is_some());
        let bomb = format!("{}{}", "[".repeat(64), "]".repeat(64));
        for hostile in [
            bomb.as_str(),
            "\u{1}",
            r#"{"type":"ping","commandId":"\ud800"}"#,
            "123",
            "",
        ] {
            let _ = parse_client_message(hostile);
        }
        let after = parse_client_message(good);
        assert_eq!(before, after);
    }

    /* ---- ADR-015: golden fixtures shared with the TS tests ---- */

    macro_rules! fixture {
        ($name:literal) => {
            json::parse(include_str!(concat!(
                "../../../packages/protocol/fixtures/live/",
                $name
            )))
            .unwrap()
        };
    }

    /// Key order is not part of the wire contract: compare objects sorted.
    fn canon(v: &Json) -> Json {
        match v {
            Json::Obj(pairs) => {
                let mut sorted: Vec<(String, Json)> =
                    pairs.iter().map(|(k, v)| (k.clone(), canon(v))).collect();
                sorted.sort_by(|a, b| a.0.cmp(&b.0));
                Json::Obj(sorted)
            }
            Json::Arr(items) => Json::Arr(items.iter().map(canon).collect()),
            other => other.clone(),
        }
    }

    #[test]
    fn parses_live_client_messages_and_rejects_bad_fields() {
        let variant = |m: &ClientMsg| match m {
            ClientMsg::SessionSubscribe { .. } => "session_subscribe",
            ClientMsg::SessionUnsubscribe { .. } => "session_unsubscribe",
            ClientMsg::SessionEnd { .. } => "session_end",
            ClientMsg::SetPermissionMode { .. } => "set_permission_mode",
            ClientMsg::McpAuth { .. } => "mcp_auth",
            ClientMsg::McpAuthCallback { .. } => "mcp_auth_callback",
            ClientMsg::McpReconnect { .. } => "mcp_reconnect",
            ClientMsg::PermissionDecision { .. } => "permission_decision",
            ClientMsg::Workspace { op, .. } => op.kind(),
            _ => "other",
        };
        for case in json::as_arr(&fixture!("client-valid.json")).unwrap() {
            let text = json::stringify(case);
            let msg = parse_client_message(&text).unwrap_or_else(|| panic!("rejected {text}"));
            assert_eq!(Some(variant(&msg)), json::get_str(case, "type"), "{text}");
        }
        for case in json::as_arr(&fixture!("client-invalid.json")).unwrap() {
            let text = json::stringify(json::get(case, "msg").unwrap());
            let why = json::get_str(case, "why").unwrap();
            assert!(parse_client_message(&text).is_none(), "{why}: {text}");
        }

        // field mapping; 3.0 is an integer to JS as well
        assert_eq!(
            parse_client_message(
                r#"{"type":"session_subscribe","commandId":"c","sessionId":"s","epoch":"e1","afterSeq":3.0}"#
            ),
            Some(ClientMsg::SessionSubscribe {
                command_id: "c".into(),
                session_id: "s".into(),
                epoch: Some("e1".into()),
                after_seq: Some(3),
            })
        );
        assert_eq!(
            parse_client_message(
                r#"{"type":"mcp_auth_callback","commandId":"c","sessionId":"s","server":"x","callbackUrl":"http://localhost:1/cb?code=k"}"#
            ),
            Some(ClientMsg::McpAuthCallback {
                command_id: "c".into(),
                session_id: "s".into(),
                server: "x".into(),
                callback_url: "http://localhost:1/cb?code=k".into(),
            })
        );

        // §3.4 bounds: the maximum passes, one more unit fails
        let mcp = |server: String| {
            format!(
                r#"{{"type":"mcp_auth","commandId":"c","sessionId":"s","server":"{server}","flow":"desktop"}}"#
            )
        };
        assert!(parse_client_message(&mcp("s".repeat(256))).is_some());
        assert!(parse_client_message(&mcp("s".repeat(257))).is_none());
        let reconnect = |server: String| {
            format!(
                r#"{{"type":"mcp_reconnect","commandId":"c","sessionId":"s","server":"{server}"}}"#
            )
        };
        assert_eq!(
            parse_client_message(&reconnect("s".repeat(256))),
            Some(ClientMsg::McpReconnect {
                command_id: "c".into(),
                session_id: "s".into(),
                server: "s".repeat(256),
            })
        );
        assert!(parse_client_message(&reconnect("s".repeat(257))).is_none());
        let callback = |len: usize| {
            format!(
                r#"{{"type":"mcp_auth_callback","commandId":"c","sessionId":"s","server":"x","callbackUrl":"http://{}"}}"#,
                "a".repeat(len - "http://".len())
            )
        };
        assert!(parse_client_message(&callback(4096)).is_some());
        assert!(parse_client_message(&callback(4097)).is_none());
        let epoch = |e: String| {
            format!(
                r#"{{"type":"session_subscribe","commandId":"c","sessionId":"s","epoch":"{e}"}}"#
            )
        };
        assert!(parse_client_message(&epoch("e".repeat(64))).is_some());
        assert!(parse_client_message(&epoch("e".repeat(65))).is_none());
        // submit_prompt: 32,000 chars. Never stricter than the phone, which
        // counts UTF-16 units: 2-byte 'é' and 4-byte emoji each count once
        let prompt = |t: String| {
            format!(r#"{{"type":"submit_prompt","commandId":"c","sessionId":"s","text":"{t}"}}"#)
        };
        assert!(parse_client_message(&prompt("p".repeat(32_000))).is_some());
        assert!(parse_client_message(&prompt("p".repeat(32_001))).is_none());
        assert!(parse_client_message(&prompt("\u{e9}".repeat(32_000))).is_some());
        assert!(parse_client_message(&prompt("\u{1F600}".repeat(32_000))).is_some());
        assert!(parse_client_message(&prompt("\u{1F600}".repeat(32_001))).is_none());
    }

    #[test]
    fn permission_decision_accepts_option_id_message_answers() {
        assert_eq!(
            parse_client_message(
                r#"{"type":"permission_decision","commandId":"c","permissionId":"p","decision":"reject","revision":2,"optionId":"deny","message":"use staging","answers":{"q1":["Postgres"],"q2":["Unit tests","Lint"]}}"#
            ),
            Some(ClientMsg::PermissionDecision {
                command_id: "c".into(),
                permission_id: "p".into(),
                decision: "reject".into(),
                revision: 2.0,
                option_id: Some("deny".into()),
                message: Some("use staging".into()),
                answers: vec![
                    ("q1".into(), vec!["Postgres".into()]),
                    ("q2".into(), vec!["Unit tests".into(), "Lint".into()]),
                ],
            })
        );
        // the legacy v2 shape is unchanged: no extras
        assert!(matches!(
            parse_client_message(
                r#"{"type":"permission_decision","commandId":"c","permissionId":"p","decision":"approve-once","revision":1}"#
            ),
            Some(ClientMsg::PermissionDecision { option_id: None, message: None, ref answers, .. })
                if answers.is_empty()
        ));
        // bounds at the limit pass, one past fails
        let decision = |extra: String| {
            format!(
                r#"{{"type":"permission_decision","commandId":"c","permissionId":"p","decision":"approve-once","revision":1,{extra}}}"#
            )
        };
        let option = |n: usize| format!(r#""optionId":"{}""#, "o".repeat(n));
        assert!(parse_client_message(&decision(option(128))).is_some());
        assert!(parse_client_message(&decision(option(129))).is_none());
        let message = |n: usize| format!(r#""message":"{}""#, "m".repeat(n));
        assert!(parse_client_message(&decision(message(4096))).is_some());
        assert!(parse_client_message(&decision(message(4097))).is_none());
        let answer = format!(r#""{}""#, "a".repeat(1024));
        let ids: Vec<String> = (0..8)
            .map(|i| format!(r#""q{i}":[{}]"#, vec![answer.as_str(); 16].join(",")))
            .collect();
        let full = decision(format!(r#""answers":{{{}}}"#, ids.join(",")));
        assert!(matches!(
            parse_client_message(&full),
            Some(ClientMsg::PermissionDecision { ref answers, .. })
                if answers.len() == 8 && answers.iter().all(|(_, a)| a.len() == 16)
        ));
        // answers must be an object of arrays of strings
        for bad in [r#"[["a"]]"#, r#"{"q":"a"}"#, r#"{"q":[1]}"#, "null"] {
            assert!(parse_client_message(&decision(format!(r#""answers":{bad}"#))).is_none());
        }
    }

    #[test]
    fn parses_workspace_messages_within_bounds() {
        let ws = |extra: &str| {
            format!(r#"{{"type":"git_stage","commandId":"c","workspaceId":"w",{extra}}}"#)
        };
        let paths = |n: usize, len: usize| {
            let p = format!(r#""{}""#, "p".repeat(len));
            ws(&format!(r#""paths":[{}]"#, vec![p.as_str(); n].join(",")))
        };
        assert!(parse_client_message(&paths(WS_PATHS_MAX, WS_PATH_MAX)).is_some());
        assert!(parse_client_message(&paths(WS_PATHS_MAX + 1, 1)).is_none());
        assert!(parse_client_message(&paths(1, WS_PATH_MAX + 1)).is_none());
        let commit = |n: usize| {
            format!(
                r#"{{"type":"git_commit","commandId":"c","workspaceId":"w","message":"{}"}}"#,
                "m".repeat(n)
            )
        };
        assert!(parse_client_message(&commit(WS_MESSAGE_MAX)).is_some());
        assert!(parse_client_message(&commit(WS_MESSAGE_MAX + 1)).is_none());
        let id = |n: usize| {
            format!(
                r#"{{"type":"git_status","commandId":"c","workspaceId":"{}"}}"#,
                "w".repeat(n)
            )
        };
        assert!(parse_client_message(&id(WS_ID_MAX)).is_some());
        assert!(parse_client_message(&id(WS_ID_MAX + 1)).is_none());
        // field mapping, mutation flag and the journal shape round trip
        let raw =
            r#"{"type":"git_diff","commandId":"c","workspaceId":"w","path":"","staged":true}"#;
        let msg = parse_client_message(raw).unwrap();
        assert_eq!(
            msg,
            ClientMsg::Workspace {
                command_id: "c".into(),
                workspace_id: "w".into(),
                op: WorkspaceOp::GitDiff {
                    path: None,
                    staged: true
                },
            }
        );
        assert!(!msg.is_mutating());
        for (typ, mutating) in [
            (r#""fs_list""#, false),
            (r#""git_push""#, true),
            (r#""git_unstage","paths":["a"]"#, true),
        ] {
            let raw = format!(r#"{{"type":{typ},"commandId":"c","workspaceId":"w"}}"#);
            let msg = parse_client_message(&raw).unwrap();
            assert_eq!(msg.is_mutating(), mutating, "{raw}");
            let ClientMsg::Workspace { op, .. } = &msg else {
                panic!("{raw}")
            };
            let back = json::stringify(&op.to_json("c", "w"));
            assert_eq!(parse_client_message(&back), Some(msg.clone()), "{back}");
        }
    }

    #[test]
    fn workspace_results_match_golden_fixtures() {
        let golden = fixture!("workspace-results.json");
        let golden = json::as_arr(&golden).unwrap();
        let raw = [
            "# branch.oid abc",
            "# branch.head main",
            "# branch.upstream origin/main",
            "# branch.ab +1 -0",
            "1 M. N... 100644 100644 100644 a b src/app.ts",
            "1 .M N... 100644 100644 100644 a b README.md",
            "2 R. N... 100644 100644 100644 a b R100 src/new.ts",
            "src/old.ts",
            "? notes.md",
            "",
        ]
        .join("\0");
        let status = ServerMsg::WorkspaceResult {
            command_id: "c-ws-5".into(),
            workspace_id: "3f2a9c1d0e4b".into(),
            result: crate::workspace::parse_status(raw.as_bytes(), false).to_json(),
        };
        assert_eq!(canon(&status.to_json()), canon(&golden[2]));

        let dir = crate::workspace::tests::temp("golden");
        std::fs::write(dir.join(".env"), "API_KEY=sk-ant-api03-fixture\n").unwrap();
        let ws =
            crate::workspace::Workspace::open(&dir.to_string_lossy(), &dir.join("data")).unwrap();
        let read = ServerMsg::WorkspaceResult {
            command_id: "c-ws-4".into(),
            workspace_id: "3f2a9c1d0e4b".into(),
            result: ws.read(".env").unwrap(),
        };
        assert_eq!(canon(&read.to_json()), canon(&golden[1]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn git_pull_and_terminal_messages_parse_within_bounds() {
        for (typ, mutating) in [
            (r#""git_pull""#, true),
            (r#""terminal_stop""#, false),
            (r#""terminal_run","command":"npm test""#, true),
        ] {
            let raw = format!(r#"{{"type":{typ},"commandId":"c","workspaceId":"w"}}"#);
            let msg = parse_client_message(&raw).unwrap();
            assert_eq!(msg.is_mutating(), mutating, "{raw}");
            let ClientMsg::Workspace { op, .. } = &msg else {
                panic!("{raw}")
            };
            let back = json::stringify(&op.to_json("c", "w"));
            assert_eq!(parse_client_message(&back), Some(msg.clone()), "{back}");
        }
        let run = |cmd: &str| {
            format!(
                r#"{{"type":"terminal_run","commandId":"c","workspaceId":"w","command":{}}}"#,
                json::stringify(&json::s(cmd))
            )
        };
        assert!(parse_client_message(&run(&"x".repeat(TERMINAL_COMMAND_MAX))).is_some());
        assert!(parse_client_message(&run(&"x".repeat(TERMINAL_COMMAND_MAX + 1))).is_none());
        assert!(parse_client_message(&run("")).is_none());
        // the journal payload carries the command line redacted
        let secret = parse_client_message(&run(
            "curl -H \"Authorization: Bearer abcdefghijklmnopqrstuvwxyz\" x",
        ))
        .unwrap();
        let ClientMsg::Workspace { op, .. } = &secret else {
            panic!()
        };
        let journal = json::stringify(&op.to_json("c", "w"));
        assert!(!journal.contains("abcdefghijklmnop"), "{journal}");
    }

    #[test]
    fn work_results_match_golden_fixtures() {
        for golden in json::as_arr(&fixture!("work-results.json")).unwrap() {
            let agent_id = json::get_str(golden, "agentId").map(str::to_string);
            let part = if agent_id.is_some() {
                "transcript"
            } else {
                "work"
            };
            let msg = ServerMsg::WorkResult {
                command_id: json::get_str(golden, "commandId").unwrap().into(),
                session_id: "ses_live_1".into(),
                agent_id,
                body: json::get(golden, part).unwrap().clone(),
            };
            assert_eq!(canon(&msg.to_json()), canon(golden));
        }
    }

    #[test]
    fn terminal_messages_match_golden_fixtures() {
        let golden = fixture!("terminal.json");
        let golden = json::as_arr(&golden).unwrap();
        let output = ServerMsg::TerminalOutput {
            command_id: "c-term-1".into(),
            workspace_id: "3f2a9c1d0e4b".into(),
            data: crate::terminal::clean("\u{1b}[32mok\u{1b}[0m 12 passing\r\n"),
        };
        assert_eq!(canon(&output.to_json()), canon(&golden[0]));
        for (i, (code, reason, truncated)) in [
            (Some(0), "exit", false),
            (None, "timeout", true),
            (None, "stopped", false),
        ]
        .into_iter()
        .enumerate()
        {
            let exit = ServerMsg::TerminalExit {
                command_id: "c-term-1".into(),
                workspace_id: "3f2a9c1d0e4b".into(),
                exit_code: code,
                reason,
                truncated,
            };
            assert_eq!(canon(&exit.to_json()), canon(&golden[i + 1]), "{i}");
        }
    }

    #[test]
    fn hello_ack_advertises_transcript_feature() {
        assert_eq!(
            FEATURES,
            [
                "transcript.v1",
                "workspace.v1",
                "auto-approve.v1",
                "accounts.v1",
                "work.v1",
                "profile.v1",
                "profile.v2",
                "devices.v1"
            ]
        );
        assert_eq!(
            FEATURES_WITH_TERMINAL,
            [
                "transcript.v1",
                "workspace.v1",
                "auto-approve.v1",
                "accounts.v1",
                "work.v1",
                "profile.v1",
                "profile.v2",
                "devices.v1",
                "terminal.v1"
            ]
        );
        let msg = ServerMsg::HelloAck {
            protocol: PROTOCOL_VERSION,
            server_time: 1_761_436_800_000,
            snapshot: Snapshot::default(),
            last_seq: 0,
            features: FEATURES,
        };
        assert_eq!(canon(&msg.to_json()), canon(&fixture!("hello-ack.json")));
    }

    #[test]
    fn transcript_messages_match_golden_fixtures() {
        // the ring keeps each op serialized once; the envelope splices them
        let golden = fixture!("transcript.json");
        let ops: Vec<String> = json::as_arr(json::get(&golden, "ops").unwrap())
            .unwrap()
            .iter()
            .map(json::stringify)
            .collect();
        assert_eq!(ops.len(), 7);
        let batch = ServerMsg::Transcript {
            session_id: "ses_live_1".into(),
            epoch: "9f86d081884c7d65".into(),
            ops,
        };
        let text = batch.to_text();
        assert_eq!(canon(&json::parse(&text).unwrap()), canon(&golden));
        assert_eq!(canon(&batch.to_json()), canon(&golden));

        let golden = fixture!("transcript-snapshot.json");
        let body = json::obj(
            ["items", "truncatedBefore", "turns", "state", "mcp"]
                .into_iter()
                .map(|k| (k, json::get(&golden, k).unwrap().clone()))
                .collect(),
        );
        let snapshot = ServerMsg::TranscriptSnapshot {
            session_id: "ses_live_1".into(),
            epoch: "9f86d081884c7d65".into(),
            seq: 3,
            body,
        };
        assert_eq!(
            canon(&json::parse(&snapshot.to_text()).unwrap()),
            canon(&golden)
        );
    }

    #[test]
    fn permission_extras_serialize_only_when_present() {
        // without extras: exactly today's keys, so v2 phones see no change
        let plain = sample_permission().to_json();
        for key in ["toolItemId", "options", "detail"] {
            assert!(json::get(&plain, key).is_none(), "{key}");
        }
        // with extras: the golden permission_requested frame
        let option =
            |id: &str, decision: &str, label: &str, scope: &'static str| PermissionOption {
                id: id.into(),
                decision: decision.into(),
                label: label.into(),
                rule: None,
                scope,
                destination: None,
                takes_message: false,
                stops_turn: false,
            };
        let pr = PermissionRequest {
            id: "claude-1:toolu_01".into(),
            native_request_id: "req_7c1e".into(),
            session_id: "ses_live_1".into(),
            agent_id: "claude-1".into(),
            host_id: "claude-1".into(),
            action: "file-write".into(),
            title: "Claude wants to write a.txt".into(),
            command: "a.txt".into(),
            args: vec![],
            directory: Some("C:\\work\\demo".into()),
            risk: "medium".into(),
            status: "pending".into(),
            supported_decisions: vec!["approve-once".into(), "reject".into()],
            revision: 1,
            fingerprint: None,
            requested_at: 1_761_436_800_300,
            expires_at: 1_761_523_200_300,
            context: "Create a.txt containing hi".into(),
            decided_at: None,
            decision: None,
            from_pc: false,
            decided_by: None,
            tool_item_id: Some("toolu_01".into()),
            options: vec![
                option("allow", "approve-once", "Allow", "once"),
                PermissionOption {
                    rule: Some("Edit(./**)".into()),
                    destination: Some(".claude/settings.local.json".into()),
                    ..option(
                        "allow-dir",
                        "approve-session",
                        "Always allow edits in this project",
                        "persistent",
                    )
                },
                PermissionOption {
                    takes_message: true,
                    ..option("deny", "reject", "Deny", "once")
                },
                PermissionOption {
                    stops_turn: true,
                    ..option("deny-stop", "reject", "Deny and stop", "once")
                },
            ],
            detail: Some(json::obj(vec![
                ("kind", json::s("edit")),
                ("path", json::s("a.txt")),
                ("patch", json::s("@@ -0,0 +1 @@\n+hi")),
            ])),
        };
        let msg = ServerMsg::Event {
            kind: EventKind::PermissionRequested(pr),
            env: Envelope {
                seq: 17,
                event_id: "evt_live_1".into(),
                occurred_at: 1_761_436_800_300,
            },
        };
        assert_eq!(
            canon(&msg.to_json()),
            canon(&fixture!("permission-requested.json"))
        );

        // Agent.live and Session.transcript follow the same rule
        let mut agent = Agent {
            id: "claude-1".into(),
            host_id: "claude-1".into(),
            kind: "claude-code".into(),
            name: "Claude Code".into(),
            state: "online".into(),
            capabilities: vec![],
            accepts_new_session: true,
            simulated: false,
            live: None,
        };
        assert!(json::get(&agent.to_json(), "live").is_none());
        agent.live = Some(AgentLive {
            prompt_while_busy: "merge",
            interrupt: true,
            end: true,
            permission_modes: vec!["default".into(), "acceptEdits".into(), "plan".into()],
            workspaces: vec![LiveWorkspace {
                id: "3f2a9c1d0e4b".into(),
                label: "demo".into(),
                path: "C:\\work\\demo".into(),
            }],
            composer: vec![],
            models: Vec::new(),
        });
        assert_eq!(
            json::stringify(json::get(&agent.to_json(), "live").unwrap()),
            r#"{"transcript":true,"promptWhileBusy":"merge","interrupt":true,"end":true,"permissionModes":["default","acceptEdits","plan"],"workspaces":[{"id":"3f2a9c1d0e4b","label":"demo","path":"C:\\work\\demo"}]}"#
        );
        // ADR-021: an OpenCode agent's models, only when it has some
        let mut live = agent.live.clone().unwrap();
        live.models = vec![("ollama/qwen3.5:4b".into(), "qwen3.5 4b".into())];
        assert_eq!(
            json::stringify(json::get(&live.to_json(), "models").unwrap()),
            r#"[{"value":"ollama/qwen3.5:4b","label":"qwen3.5 4b"}]"#
        );
        let mut session = Session {
            id: "ses_live_1".into(),
            agent_id: "claude-1".into(),
            host_id: "claude-1".into(),
            title: "t".into(),
            project: "p".into(),
            status: "idle".into(),
            progress: 0,
            created_at: 0,
            last_activity_at: 0,
            prompt: None,
            timeline: vec![],
            output: vec![],
            files: vec![],
            transcript: false,
            live_pc: false,
            forked_from: None,
            auto_approve: false,
        };
        assert!(json::get(&session.to_json(), "transcript").is_none());
        session.transcript = true;
        assert_eq!(
            json::get(&session.to_json(), "transcript"),
            Some(&Json::Bool(true))
        );
        // ADR-018: livePc and forkedFrom only when set
        assert!(json::get(&session.to_json(), "livePc").is_none());
        assert!(json::get(&session.to_json(), "forkedFrom").is_none());
        session.live_pc = true;
        session.forked_from = Some("fix the parser".into());
        let v = session.to_json();
        assert_eq!(json::get(&v, "livePc"), Some(&Json::Bool(true)));
        assert_eq!(json::get_str(&v, "forkedFrom"), Some("fix the parser"));
        let mut p = sample_permission();
        assert!(json::get(&p.to_json(), "fromPc").is_none());
        p.from_pc = true;
        assert_eq!(json::get(&p.to_json(), "fromPc"), Some(&Json::Bool(true)));
    }
    /// ADR-017: the composer messages, from the fixtures the TS suite reads,
    /// plus the size bounds at their edges.
    #[test]
    fn parses_composer_messages_and_rejects_bad_fields() {
        for case in json::as_arr(&fixture!("composer-valid.json")).unwrap() {
            let text = json::stringify(case);
            assert!(parse_client_message(&text).is_some(), "rejected {text}");
        }
        for case in json::as_arr(&fixture!("composer-invalid.json")).unwrap() {
            let text = json::stringify(json::get(case, "msg").unwrap());
            let why = json::get_str(case, "why").unwrap();
            assert!(parse_client_message(&text).is_none(), "{why}: {text}");
        }
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8DwnwGMgRQAH+4D/dJQfRoAAAAASUVORK5CYII=";
        assert_eq!(
            parse_client_message(&format!(
                r#"{{"type":"submit_prompt","commandId":"c","sessionId":"s","text":"t","images":[{{"mediaType":"image/png","data":"{png}"}}]}}"#
            )),
            Some(ClientMsg::SubmitPrompt {
                command_id: "c".into(),
                session_id: "s".into(),
                text: "t".into(),
                images: vec![PromptImage {
                    media_type: "image/png".into(),
                    data: png.into(),
                }],
                fork: false,
            })
        );
        // ADR-018: fork is absent or a boolean
        let fork = |v: &str| {
            parse_client_message(&format!(
                r#"{{"type":"submit_prompt","commandId":"c","sessionId":"s","text":"t","fork":{v}}}"#
            ))
        };
        assert!(matches!(
            fork("true"),
            Some(ClientMsg::SubmitPrompt { fork: true, .. })
        ));
        assert!(matches!(
            fork("false"),
            Some(ClientMsg::SubmitPrompt { fork: false, .. })
        ));
        assert!(fork("\"yes\"").is_none());
        assert!(fork("1").is_none());
        // the data cap is on all images together: 180,000 chars pass, one
        // more quad fails (also when split across images)
        let image = |len: usize| {
            format!(
                r#"{{"mediaType":"image/gif","data":"R0lGOD{}"}}"#,
                "A".repeat(len - 6)
            )
        };
        let prompt = |images: &[String]| {
            format!(
                r#"{{"type":"submit_prompt","commandId":"c","sessionId":"s","text":"t","images":[{}]}}"#,
                images.join(",")
            )
        };
        let max = PROMPT_IMAGES_DATA_MAX;
        assert!(parse_client_message(&prompt(&[image(max)])).is_some());
        assert!(parse_client_message(&prompt(&[image(max + 4)])).is_none());
        assert!(parse_client_message(&prompt(&[image(max / 2), image(max / 2)])).is_some());
        assert!(parse_client_message(&prompt(&[image(max / 2), image(max / 2 + 4)])).is_none());
        // titles count UTF-16 units like the phone: 40 emoji = 80 units
        let rename = |t: &str| {
            parse_client_message(&format!(
                r#"{{"type":"rename_session","commandId":"c","sessionId":"s","title":{}}}"#,
                json::stringify(&json::s(t))
            ))
        };
        assert!(rename(&"\u{1F600}".repeat(40)).is_some());
        assert!(rename(&format!("{}x", "\u{1F600}".repeat(40))).is_none());
        assert!(rename(&"t".repeat(80)).is_some());
        // Claude models: the aliases and claude- ids only, 64 chars at most
        for good in [
            "default", "sonnet", "opus", "haiku", "fable", "opusplan", "claude-x",
        ] {
            assert!(is_model(good) && is_claude_model(good), "{good}");
        }
        let long = format!("claude-{}", "a".repeat(57));
        assert!(is_claude_model(&long) && !is_model(&format!("{long}a")));
        // a runtime id (ADR-022) is a wire model, never a Claude one
        assert!(is_model("gpt-5") && !is_claude_model("gpt-5"));
        for bad in ["", "claude-", "claude-A", "claude-a b", "-model"] {
            assert!(!is_model(bad), "{bad}");
        }
        assert!(!is_claude_model("claude-a/b"));
        // ADR-021 OpenCode provider/model ids
        for good in [
            "ollama/qwen3.5:4b",
            "opencode/big-pickle",
            "openrouter/anthropic/claude-3.5-sonnet",
            "cloudflare/@cf/meta/llama-3",
        ] {
            assert!(is_model(good) && !is_claude_model(good), "{good}");
        }
        let long = format!("p/{}", "a".repeat(62));
        assert!(is_model(&long) && !is_model(&format!("{long}a")));
        for bad in ["claude-", "claude-A", "gpt-5", "best"] {
            assert!(!is_claude_model(bad), "{bad}");
        }
        // the wire: any runtime's model name (Codex lists gpt-6-luna, gpt-5.6-terra)
        for good in ["gpt-6-luna", "gpt-5.6-terra", "o4-mini", "codex_mini"] {
            assert!(is_model(good), "{good}");
        }
        for bad in [
            "/m",
            "p/",
            "-p/m",
            "p/-m",
            "p//m",
            "p/m n",
            "p/m;calc",
            "p m/x",
            "p/m$x",
            "",
            "claude-",
            "claude-A",
            "claude-a b",
            "-model",
            ".hidden",
            "gpt-5.",
            "sonnet[1m]",
        ] {
            assert!(!is_model(bad), "{bad}");
        }
        // ADR-022: on the wire, any runtime's model id; Claude's still pass
        for good in [
            "default",
            "claude-sonnet-4-6",
            "gemini-3.8-flash-low",
            "gpt-oss-120b-medium",
            "gpt-5",
        ] {
            assert!(is_model_name(good), "{good}");
        }
        for bad in [
            "",
            "Opus",
            "claude-",
            "-model",
            "--dangerously-skip-permissions",
            "gemini-3.8 flash",
            "claude-opus;calc",
        ] {
            assert!(!is_model_name(bad), "{bad}");
        }
        assert!(!is_model_name(&format!("claude-{}", "a".repeat(58))));
        // `models` on Agent.live only when there are some
        let mut live = AgentLive {
            prompt_while_busy: "merge",
            interrupt: true,
            end: true,
            permission_modes: vec![],
            workspaces: vec![],
            composer: vec![],
            models: vec![],
        };
        assert!(!json::stringify(&live.to_json()).contains("models"));
        live.models = vec![(
            "gemini-3.8-flash-low".into(),
            "Gemini 3.8 Flash (Low)".into(),
        )];
        assert!(json::stringify(&live.to_json()).contains(
            r#""models":[{"value":"gemini-3.8-flash-low","label":"Gemini 3.8 Flash (Low)"}]"#
        ));
    }

    #[test]
    fn model_name_rules_table() {
        struct ModelCase {
            name: String,
            claude: bool,
            provider: bool,
            runtime: bool,
            model: bool,
        }
        let cases = vec![
            // 64 / 65 char boundary
            ModelCase {
                name: "a".repeat(64),
                claude: false,
                provider: false,
                runtime: true,
                model: true,
            },
            ModelCase {
                name: "a".repeat(65),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: format!("claude-{}", "a".repeat(57)),
                claude: true,
                provider: false,
                runtime: true,
                model: true,
            },
            ModelCase {
                name: format!("claude-{}", "a".repeat(58)),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: format!("provider/{}", "a".repeat(55)),
                claude: false,
                provider: true,
                runtime: false,
                model: true,
            },
            ModelCase {
                name: format!("provider/{}", "a".repeat(56)),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            // Leading / trailing punctuation
            ModelCase {
                name: ".dot".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "dot.".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "-dash".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "dash-".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "_under".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "under_".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "/slash".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "slash/".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: ":colon".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "colon:".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "@at".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "at@".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            // Casing and charset
            ModelCase {
                name: "GPT-4".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "Opus".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "gemini-🦀".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "--flag".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "a;b".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "a b".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            // Specific prompt requirements
            ModelCase {
                name: "claude-".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "best".into(),
                claude: false,
                provider: false,
                runtime: true,
                model: true,
            },
            ModelCase {
                name: "ollama/qwen3.5:4b".into(),
                claude: false,
                provider: true,
                runtime: false,
                model: true,
            },
            ModelCase {
                name: "gpt-6-luna".into(),
                claude: false,
                provider: false,
                runtime: true,
                model: true,
            },
            ModelCase {
                name: "gemini-3.8-flash-low".into(),
                claude: false,
                provider: false,
                runtime: true,
                model: true,
            },
            ModelCase {
                name: "codex_mini".into(),
                claude: false,
                provider: false,
                runtime: true,
                model: true,
            },
            // Aliases and standard Claude / Provider models
            ModelCase {
                name: "default".into(),
                claude: true,
                provider: false,
                runtime: true,
                model: true,
            },
            ModelCase {
                name: "sonnet".into(),
                claude: true,
                provider: false,
                runtime: true,
                model: true,
            },
            ModelCase {
                name: "claude-3-5-sonnet".into(),
                claude: true,
                provider: false,
                runtime: true,
                model: true,
            },
            ModelCase {
                name: "cloudflare/@cf/meta/llama-3".into(),
                claude: false,
                provider: true,
                runtime: false,
                model: true,
            },
            ModelCase {
                name: "provider/-model".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "-provider/model".into(),
                claude: false,
                provider: false,
                runtime: false,
                model: false,
            },
            ModelCase {
                name: "openrouter/anthropic/claude-3.5-sonnet".into(),
                claude: false,
                provider: true,
                runtime: false,
                model: true,
            },
        ];

        for c in cases {
            assert_eq!(
                is_claude_model(&c.name),
                c.claude,
                "is_claude_model mismatch for {:?}",
                c.name
            );
            assert_eq!(
                is_provider_model(&c.name),
                c.provider,
                "is_provider_model mismatch for {:?}",
                c.name
            );
            assert_eq!(
                is_runtime_model(&c.name),
                c.runtime,
                "is_runtime_model mismatch for {:?}",
                c.name
            );
            assert_eq!(
                is_model(&c.name),
                c.model,
                "is_model mismatch for {:?}",
                c.name
            );
            assert_eq!(
                is_model_name(&c.name),
                c.model,
                "is_model_name mismatch for {:?}",
                c.name
            );
        }
    }
}
