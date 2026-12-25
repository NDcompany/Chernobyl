//! ADR-028: what works for a Claude Code session besides the conversation:
//! sub-agents, background commands, scheduled prompts, hooks, and the
//! commands it knows. Everything is read, when a phone asks, from what Claude
//! Code itself keeps on this PC:
//!
//! - `<session>/subagents/**/agent-<id>.meta.json` beside the transcript, one
//!   per sub-agent, with its own transcript next to it
//! - the end of the session's transcript ([`SCAN_BYTES`]): background tasks,
//!   schedules, and how each of them ended
//! - `settings.json` (user, project, project-local) and the enabled plugins:
//!   hooks, commands and skills
//!
//! None of these files is documented by Anthropic (seen in 2.1.x). A missing
//! or different one leaves its part of the answer empty. Nothing is written,
//! run, journaled or logged; texts are redacted and cut.

use crate::claude_history::{iso_ms, mtime_ms, replay_agent};
use crate::json::{self, Json};
use crate::runtime_io::{redact, show_format_chars};
use crate::transcript::Hub;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Sub-agents listed, newest first; a session can have had hundreds.
const AGENTS_MAX: usize = 200;
/// Read from the end of the transcript. Claude Code repeats what still runs
/// after each compaction, so what is older has ended.
const SCAN_BYTES: u64 = 32 << 20;
const LINE_MAX: usize = 4 << 20;
/// Ended background tasks kept beside the running ones.
const ENDED_MAX: usize = 20;
const COMMANDS_MAX: usize = 300;
const HOOKS_MAX: usize = 60;
const SET_UP_FRESH: Duration = Duration::from_secs(300);
const TEXT_MAX: usize = 160;
/// Settings, metadata and front matter are far smaller.
const FILE_MAX: u64 = 1 << 20;
/// An unfinished sub-agent that wrote this recently is at work; one command
/// inside it may take this long without a line.
const QUIET_MS: i64 = 30 * 60 * 1000;

pub struct Session<'a> {
    pub path: &'a Path,
    pub cwd: &'a Path,
    /// Claude's config folder (`~/.claude`).
    pub config: &'a Path,
    /// A Claude Code process holds this session now. Its background tasks and
    /// schedules live in that process and end with it.
    pub open: bool,
}

/// `SessionWork` of the protocol.
pub fn read(s: &Session, now: i64) -> Json {
    let scan = Scan::of(s.path);
    let (agents, total) = agents(s, &scan.ended, now);
    let (hooks, commands) = set_up(s);
    json::obj(vec![
        ("asOf", Json::Int(now)),
        ("agents", Json::Arr(agents)),
        ("agentsTotal", Json::Int(total as i64)),
        ("tasks", Json::Arr(scan.tasks(s.open, now))),
        ("schedules", Json::Arr(scan.schedules(s.open, now))),
        ("hooks", Json::Arr(hooks)),
        ("commands", Json::Arr(commands)),
    ])
}

/// Hooks and commands. With many plugins that is hundreds of small files,
/// seconds from a cold disk, and they rarely change: the last answer of the
/// same folder serves for [`SET_UP_FRESH`].
fn set_up(s: &Session) -> (Vec<Json>, Vec<Json>) {
    type Last = (PathBuf, PathBuf, Instant, Vec<Json>, Vec<Json>);
    static LAST: Mutex<Option<Last>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((cwd, config, at, h, c)) = &*last
        && cwd == s.cwd
        && config == s.config
        && at.elapsed() < SET_UP_FRESH
    {
        return (h.clone(), c.clone());
    }
    let plugins = plugins(s);
    let (h, c) = (hooks(s, &plugins), commands(s, &plugins));
    *last = Some((
        s.cwd.to_path_buf(),
        s.config.to_path_buf(),
        Instant::now(),
        h.clone(),
        c.clone(),
    ));
    (h, c)
}

fn clip(s: &str) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let one = show_format_chars(&redact(&one));
    if one.chars().count() <= TEXT_MAX {
        return one;
    }
    one.chars().take(TEXT_MAX - 1).collect::<String>() + "…"
}

fn small_json(path: &Path) -> Option<Json> {
    let f = File::open(path).ok()?;
    let mut text = String::new();
    f.take(FILE_MAX).read_to_string(&mut text).ok()?;
    json::parse(&text).ok()
}

/* ------------------------------ sub-agents ------------------------------ */

/// `a<hex>` in the versions seen; a file name is made of it, so nothing that
/// could leave the folder.
pub fn is_agent_id(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `(id, meta file)` of every sub-agent: the folder itself and one folder per
/// workflow run.
fn agent_files(session: &Path) -> Vec<(String, PathBuf)> {
    let root = session.with_extension("").join("subagents");
    let mut dirs = vec![root.clone()];
    for run in std::fs::read_dir(root.join("workflows"))
        .into_iter()
        .flatten()
        .flatten()
    {
        if run.file_type().is_ok_and(|t| t.is_dir()) {
            dirs.push(run.path());
        }
    }
    let mut out = Vec::new();
    for f in dirs
        .iter()
        .filter_map(|d| std::fs::read_dir(d).ok())
        .flatten()
        .flatten()
    {
        let name = f.file_name().to_string_lossy().into_owned();
        if let Some(id) = name
            .strip_prefix("agent-")
            .and_then(|n| n.strip_suffix(".meta.json"))
            && is_agent_id(id)
        {
            out.push((id.to_string(), f.path()));
        }
    }
    out
}

fn transcript_of(meta: &Path, id: &str) -> PathBuf {
    meta.with_file_name(format!("agent-{id}.jsonl"))
}

fn agents(s: &Session, ended: &HashMap<String, &'static str>, now: i64) -> (Vec<Json>, usize) {
    let mut files: Vec<_> = agent_files(s.path)
        .into_iter()
        .filter_map(|(id, meta)| {
            let own = transcript_of(&meta, &id);
            Some((mtime_ms(&own).or_else(|| mtime_ms(&meta))?, id, meta, own))
        })
        .collect();
    files.sort_by_key(|f| std::cmp::Reverse(f.0));
    let total = files.len();
    files.truncate(AGENTS_MAX);
    let list = files.into_iter().filter_map(|(at, id, meta, own)| {
        let m = small_json(&meta)?;
        let status = match ended.get(&id) {
            Some(end) => end,
            None if json::get_bool(&m, "finished") == Some(true) => "done",
            None if s.open && now - at < QUIET_MS => "running",
            None => "ended",
        };
        let kind = json::get_str(&m, "agentType").unwrap_or("agent");
        let title = json::get_str(&m, "description").unwrap_or("");
        let mut f = vec![
            ("id", json::s(&id)),
            ("kind", json::s(&clip(kind))),
            ("title", json::s(&clip(title))),
            ("status", json::s(status)),
            ("startedAt", Json::Int(started(&own).unwrap_or(at).min(at))),
        ];
        if status != "running" {
            f.push(("endedAt", Json::Int(at)));
        }
        for (key, from) in [("model", "model"), ("group", "workflowPhase")] {
            if let Some(v) = json::get_str(&m, from).filter(|v| !v.is_empty()) {
                f.push((key, json::s(&clip(v))));
            }
        }
        if let Some(p) = json::get_str(&m, "parentAgentId").filter(|p| is_agent_id(p)) {
            f.push(("parentId", json::s(p)));
        }
        Some(json::obj(f))
    });
    (list.collect(), total)
}

/// The first timestamp of a transcript.
fn started(path: &Path) -> Option<i64> {
    let mut head = Vec::new();
    File::open(path)
        .ok()?
        .take(64 << 10)
        .read_to_end(&mut head)
        .ok()?;
    let text = String::from_utf8_lossy(&head);
    let (_, rest) = text.split_once("\"timestamp\":\"")?;
    iso_ms(rest.split('"').next()?)
}

/// One sub-agent's conversation: `items`, `turns` and `truncatedBefore` as in
/// a `transcript_snapshot`, redacted and capped by the same hub code.
pub fn agent_transcript(
    session: &Path,
    id: &str,
    adapter: &str,
    cwd: &str,
    now: i64,
) -> Result<Json, String> {
    const GONE: &str = "this sub-agent's record is no longer on the computer";
    let (_, meta) = agent_files(session)
        .into_iter()
        .find(|(i, _)| i == id)
        .ok_or(GONE)?;
    let ops = replay_agent(&transcript_of(&meta, id), adapter, id, cwd).map_err(|_| GONE)?;
    let mut hub = Hub::default();
    hub.ensure(id, now);
    for op in ops {
        hub.push(id, op, now);
    }
    Ok(hub.body(id).unwrap_or(Json::Null))
}

/* ------------------ background tasks and schedules ------------------ */

#[derive(Debug, Clone, PartialEq)]
struct Task {
    id: String,
    /// command | monitor
    kind: &'static str,
    title: String,
    started: i64,
    ended: Option<i64>,
    /// A monitor that stops by itself then.
    until: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
struct Schedule {
    id: String,
    title: String,
    cron: Option<String>,
    recurring: bool,
    next: Option<i64>,
    /// Claude Code drops it then.
    until: Option<i64>,
}

#[derive(Default)]
struct Scan {
    /// Tool calls whose result names the task they started: tool id ->
    /// (tool, input).
    calls: HashMap<String, (String, Json)>,
    tasks: Vec<Task>,
    /// done | failed | stopped, by task id (sub-agents are tasks too).
    ended: HashMap<String, &'static str>,
    crons: Vec<Schedule>,
    wakeup: Option<Schedule>,
}

/// What a line of interest contains; the rest is never parsed.
const MARKS: [&str; 14] = [
    "task-notification",
    "\"backgroundTaskId\"",
    "\"run_in_background\"",
    "\"task_status\"",
    "\"session_cron_carry\"",
    "\"task_id\"",
    "\"taskId\"",
    "\"scheduledFor\"",
    "\"humanSchedule\"",
    "\"Monitor\"",
    "\"CronCreate\"",
    "\"CronDelete\"",
    "\"ScheduleWakeup\"",
    "\"TaskStop\"",
];
const TOOLS: [&str; 5] = [
    "Monitor",
    "CronCreate",
    "CronDelete",
    "ScheduleWakeup",
    "TaskStop",
];

impl Scan {
    fn of(path: &Path) -> Scan {
        let mut scan = Scan::default();
        let Ok(mut f) = File::open(path) else {
            return scan;
        };
        let len = f.metadata().map_or(0, |m| m.len());
        let start = len.saturating_sub(SCAN_BYTES);
        let mut buf = Vec::new();
        if f.seek(SeekFrom::Start(start)).is_err()
            || f.take(SCAN_BYTES).read_to_end(&mut buf).is_err()
        {
            return scan;
        }
        let text = String::from_utf8_lossy(&buf);
        for line in text.split('\n').skip(usize::from(start > 0)) {
            scan.line(line);
        }
        scan
    }

    fn line(&mut self, line: &str) {
        if line.len() > LINE_MAX
            || !(MARKS.iter().any(|m| line.contains(m))
                // the result of a CronDelete names only the id
                || self.calls.keys().any(|id| line.contains(id.as_str())))
        {
            return;
        }
        let Ok(v) = json::parse(line) else { return };
        let ts = json::get_str(&v, "timestamp").and_then(iso_ms).unwrap_or(0);
        match json::get_str(&v, "type") {
            Some("assistant") => self.asked(&v),
            Some("user") => {
                let content = json::get(&v, "message").and_then(|m| json::get(m, "content"));
                match content {
                    Some(Json::Str(s)) => self.notified(s, ts),
                    Some(Json::Arr(blocks)) => {
                        for b in blocks {
                            if let Some(t) = json::get_str(b, "text") {
                                self.notified(t, ts);
                            }
                            if let Some(id) = json::get_str(b, "tool_use_id") {
                                self.answered(id, json::get(&v, "toolUseResult"), ts);
                            }
                        }
                    }
                    _ => {}
                }
            }
            Some("queue-operation") => {
                if let Some(s) = json::get_str(&v, "content") {
                    self.notified(s, ts);
                }
            }
            Some("attachment") => {
                if let Some(a) = json::get(&v, "attachment") {
                    self.carried(a, ts);
                }
            }
            _ => {}
        }
    }

    fn asked(&mut self, v: &Json) {
        let blocks = json::get(v, "message")
            .and_then(|m| json::get(m, "content"))
            .and_then(json::as_arr)
            .unwrap_or(&[]);
        for b in blocks {
            let (Some("tool_use"), Some(id), Some(name), Some(input)) = (
                json::get_str(b, "type"),
                json::get_str(b, "id"),
                json::get_str(b, "name"),
                json::get(b, "input"),
            ) else {
                continue;
            };
            if TOOLS.contains(&name) || json::get_bool(input, "run_in_background") == Some(true) {
                self.calls
                    .insert(id.to_string(), (name.to_string(), input.clone()));
            }
        }
    }

    fn answered(&mut self, tool_id: &str, result: Option<&Json>, ts: i64) {
        let call = self.calls.remove(tool_id);
        let Some(r) = result.filter(|r| matches!(r, Json::Obj(_))) else {
            return; // refused or failed
        };
        let words = |input: &Json| {
            ["description", "command", "prompt", "reason"]
                .iter()
                .find_map(|k| json::get_str(input, k))
                .map(clip)
        };
        if let Some(id) = json::get_str(r, "backgroundTaskId") {
            let title = call.as_ref().and_then(|(_, i)| words(i));
            return self.start(id, "command", title, ts, None);
        }
        let Some((name, input)) = call else { return };
        match name.as_str() {
            "Monitor" => {
                if let Some(id) = json::get_str(r, "taskId") {
                    let until = json::get_i64(r, "timeoutMs")
                        .filter(|t| *t > 0 && json::get_bool(r, "persistent") != Some(true))
                        .map(|t| ts + t);
                    self.start(id, "monitor", words(&input), ts, until);
                }
            }
            "TaskStop" => {
                if let Some(id) = json::get_str(r, "task_id") {
                    self.end(id, "stopped", ts);
                }
            }
            "CronCreate" => {
                if let Some(id) = json::get_str(r, "id") {
                    self.cron(Schedule {
                        id: id.to_string(),
                        title: json::get_str(&input, "prompt")
                            .map(clip)
                            .unwrap_or_default(),
                        cron: json::get_str(&input, "cron").map(clip),
                        recurring: json::get_bool(r, "recurring") != Some(false),
                        next: json::get_i64(r, "nextFireAt"),
                        until: None,
                    });
                }
            }
            "CronDelete" => {
                if let Some(id) = json::get_str(&input, "id") {
                    self.crons.retain(|c| c.id != id);
                }
            }
            "ScheduleWakeup" => {
                // `stop: true` ends the loop: its result names no time
                self.wakeup = json::get_i64(r, "scheduledFor").map(|at| Schedule {
                    id: "wakeup".into(),
                    title: json::get_str(&input, "reason")
                        .map(clip)
                        .unwrap_or_default(),
                    cron: None,
                    recurring: false,
                    next: Some(at),
                    until: None,
                });
            }
            _ => {}
        }
    }

    /// What Claude Code repeats after a compaction.
    fn carried(&mut self, a: &Json, ts: i64) {
        match json::get_str(a, "type") {
            Some("task_status") => {
                let Some(id) = json::get_str(a, "taskId") else {
                    return;
                };
                match json::get_str(a, "status") {
                    Some("running") if json::get_str(a, "taskType") == Some("local_bash") => {
                        let kind =
                            match json::get(a, "shell").and_then(|s| json::get_str(s, "kind")) {
                                Some("monitor") => "monitor",
                                _ => "command",
                            };
                        let title = json::get_str(a, "description").map(clip);
                        self.start(id, kind, title, ts, None);
                    }
                    Some(s) => {
                        if let Some(end) = ending(s) {
                            self.end(id, end, ts);
                        }
                    }
                    None => {}
                }
            }
            Some("session_cron_carry") => {
                // the full list: one that is not in it is gone
                let list = json::get(a, "tasks").and_then(json::as_arr).unwrap_or(&[]);
                let ids: Vec<_> = list.iter().filter_map(|t| json::get_str(t, "id")).collect();
                self.crons.retain(|c| ids.contains(&c.id.as_str()));
                for t in list {
                    let Some(id) = json::get_str(t, "id") else {
                        continue;
                    };
                    let known = self.crons.iter().find(|c| c.id == id);
                    self.cron(Schedule {
                        id: id.to_string(),
                        title: json::get_str(t, "prompt").map(clip).unwrap_or_default(),
                        cron: json::get_str(t, "cron").map(clip),
                        recurring: json::get_bool(t, "recurring") == Some(true),
                        next: known.and_then(|c| c.next),
                        until: json::get_i64(t, "createdAt")
                            .zip(json::get_i64(t, "maxAgeMs"))
                            .map(|(at, age)| at + age),
                    });
                }
            }
            Some("queued_command") => {
                if let Some(s) = json::get_str(a, "prompt") {
                    self.notified(s, ts);
                }
            }
            _ => {}
        }
    }

    /// `<task-notification>` with a `<status>`: the task is over. One without
    /// is an event of a monitor that goes on.
    fn notified(&mut self, text: &str, ts: i64) {
        for part in text.split("<task-notification>").skip(1) {
            // the result of a sub-agent may quote anything: only what is before
            let head = part.split("<result>").next().unwrap_or(part);
            let tag = |name: &str| {
                let (_, rest) = head.split_once(&format!("<{name}>"))?;
                Some(rest.split_once(&format!("</{name}>"))?.0.trim())
            };
            if let (Some(id), Some(end)) = (tag("task-id"), tag("status").and_then(ending)) {
                self.end(id, end, ts);
            }
        }
    }

    fn start(
        &mut self,
        id: &str,
        kind: &'static str,
        title: Option<String>,
        ts: i64,
        until: Option<i64>,
    ) {
        self.ended.remove(id);
        if self.tasks.iter().any(|t| t.id == id) {
            return;
        }
        self.tasks.push(Task {
            id: id.to_string(),
            kind,
            title: title.unwrap_or_default(),
            started: ts,
            ended: None,
            until,
        });
    }

    fn end(&mut self, id: &str, end: &'static str, ts: i64) {
        // the same end is written up to three times; the first says when
        if self.ended.insert(id.to_string(), end).is_none()
            && let Some(t) = self.tasks.iter_mut().find(|t| t.id == id)
        {
            t.ended = Some(ts);
        }
    }

    fn cron(&mut self, c: Schedule) {
        self.crons.retain(|x| x.id != c.id);
        self.crons.push(c);
    }

    /// Running ones first, then the last few that ended, newest first.
    fn tasks(&self, open: bool, now: i64) -> Vec<Json> {
        let mut list: Vec<(&Task, &'static str, Option<i64>)> = self
            .tasks
            .iter()
            .map(|t| match self.ended.get(&t.id) {
                Some(end) => (t, *end, t.ended),
                None if t.until.is_some_and(|u| u <= now) => (t, "ended", t.until),
                None if open => (t, "running", None),
                None => (t, "ended", None),
            })
            .collect();
        list.sort_by_key(|(t, status, end)| {
            (
                *status != "running",
                std::cmp::Reverse(end.unwrap_or(t.started)),
            )
        });
        let running = list.iter().filter(|x| x.1 == "running").count();
        list.truncate(running + ENDED_MAX);
        list.into_iter()
            .map(|(t, status, end)| {
                let mut f = vec![
                    ("id", json::s(&t.id)),
                    ("kind", json::s(t.kind)),
                    ("title", json::s(&t.title)),
                    ("status", json::s(status)),
                    ("startedAt", Json::Int(t.started)),
                ];
                if let Some(at) = end {
                    f.push(("endedAt", Json::Int(at)));
                }
                json::obj(f)
            })
            .collect()
    }

    // ponytail: only the schedules a session keeps itself; durable ones
    // (`scheduled_tasks.json` in the project) when somebody uses them
    fn schedules(&self, open: bool, now: i64) -> Vec<Json> {
        if !open {
            return Vec::new();
        }
        self.crons
            .iter()
            .chain(&self.wakeup)
            .filter(|c| c.until.is_none_or(|u| u > now))
            .filter(|c| c.recurring || c.next.is_some_and(|n| n > now))
            .map(|c| {
                let mut f = vec![
                    ("id", json::s(&c.id)),
                    ("title", json::s(&c.title)),
                    ("recurring", Json::Bool(c.recurring)),
                ];
                if let Some(cron) = &c.cron {
                    f.push(("cron", json::s(cron)));
                }
                if let Some(at) = c.next.filter(|n| *n > now) {
                    f.push(("nextAt", Json::Int(at)));
                }
                json::obj(f)
            })
            .collect()
    }
}

fn ending(status: &str) -> Option<&'static str> {
    match status {
        "completed" => Some("done"),
        "failed" => Some("failed"),
        "killed" | "stopped" => Some("stopped"),
        _ => None,
    }
}

/* ------------------------- hooks and commands ------------------------- */

struct Plugin {
    name: String,
    path: PathBuf,
}

fn settings(s: &Session) -> [(&'static str, PathBuf); 3] {
    [
        ("user", s.config.join("settings.json")),
        ("project", s.cwd.join(".claude").join("settings.json")),
        ("project", s.cwd.join(".claude").join("settings.local.json")),
    ]
}

/// The enabled plugins and where they are installed.
fn plugins(s: &Session) -> Vec<Plugin> {
    let mut on: Vec<(String, bool)> = Vec::new();
    for (_, file) in settings(s) {
        if let Some(Json::Obj(list)) =
            small_json(&file).and_then(|v| json::get(&v, "enabledPlugins").cloned())
        {
            for (id, v) in list {
                on.retain(|(i, _)| *i != id);
                on.push((id, json::as_bool(&v) == Some(true)));
            }
        }
    }
    let installed = small_json(&s.config.join("plugins").join("installed_plugins.json"));
    let Some(all) = installed.as_ref().and_then(|v| json::get(v, "plugins")) else {
        return Vec::new();
    };
    on.into_iter()
        .filter(|(_, on)| *on)
        .filter_map(|(id, _)| {
            let entry = json::get(all, &id)?;
            let entry = json::as_arr(entry)
                .and_then(<[Json]>::first)
                .unwrap_or(entry);
            Some(Plugin {
                name: id.split('@').next().unwrap_or(&id).to_string(),
                path: PathBuf::from(json::get_str(entry, "installPath")?),
            })
        })
        .collect()
}

fn hooks(s: &Session, plugins: &[Plugin]) -> Vec<Json> {
    let mut out = Vec::new();
    let files = settings(s)
        .into_iter()
        .map(|(from, f)| (from.to_string(), f))
        .chain(
            plugins
                .iter()
                .map(|p| (clip(&p.name), p.path.join("hooks").join("hooks.json"))),
        );
    for (from, file) in files {
        let Some(Json::Obj(events)) =
            small_json(&file).and_then(|v| json::get(&v, "hooks").cloned())
        else {
            continue;
        };
        for (event, groups) in &events {
            for g in json::as_arr(groups).unwrap_or(&[]) {
                let matcher = json::get_str(g, "matcher").filter(|m| !m.is_empty() && *m != "*");
                for h in json::get(g, "hooks").and_then(json::as_arr).unwrap_or(&[]) {
                    let what = json::get_str(h, "command")
                        .map(program)
                        .or_else(|| json::get_str(h, "type").map(clip))
                        .unwrap_or_default();
                    let mut f = vec![
                        ("event", json::s(&clip(event))),
                        ("runs", json::s(&what)),
                        ("from", json::s(&from)),
                    ];
                    if let Some(m) = matcher {
                        f.push(("matcher", json::s(&clip(m))));
                    }
                    out.push(json::obj(f));
                    if out.len() == HOOKS_MAX {
                        return out;
                    }
                }
            }
        }
    }
    out
}

/// The script a hook's command line runs, by file name only: the line itself
/// can carry paths and keys.
fn program(command: &str) -> String {
    const SCRIPTS: [&str; 8] = [".py", ".js", ".mjs", ".cjs", ".ts", ".sh", ".ps1", ".cmd"];
    let name = |word: &str| {
        let word = word.trim_matches(|c| matches!(c, '"' | '\'' | ';' | ')'));
        word.rsplit(['/', '\\']).next().unwrap_or(word).to_string()
    };
    let words: Vec<String> = command.split_whitespace().map(name).collect();
    let ends = |w: &&String, with: &[&str]| {
        let w = w.to_ascii_lowercase();
        with.iter().any(|e| w.ends_with(e))
    };
    let script = words.iter().find(|w| ends(w, &SCRIPTS));
    let exe = || words.iter().find(|w| ends(w, &[".exe"]));
    clip(
        script
            .or_else(exe)
            .or(words.first())
            .map_or("", String::as_str),
    )
}

/// Commands and skills on disk, the user's and the project's before the
/// plugins'. A running session also reports its own list (`slashCommands`).
fn commands(s: &Session, plugins: &[Plugin]) -> Vec<Json> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let own = [s.cwd.join(".claude"), s.config.to_path_buf()];
    let places = own.iter().map(|d| (None, d.as_path())).chain(
        plugins
            .iter()
            .map(|p| (Some(p.name.as_str()), p.path.as_path())),
    );
    for (plugin, dir) in places {
        for (name, file) in command_files(dir) {
            if out.len() == COMMANDS_MAX {
                return out;
            }
            let name = plugin.map_or(name.clone(), |p| format!("{p}:{name}"));
            if !name_ok(&name) || !seen.insert(name.clone()) {
                continue;
            }
            let Some(head) = front_matter(&file) else {
                continue;
            };
            if field(&head, "user-invocable") == Some("false") {
                continue;
            }
            let mut f = vec![("name", json::s(&name))];
            if let Some(d) = field(&head, "description").filter(|d| !d.is_empty()) {
                f.push(("description", json::s(&clip(d))));
            }
            out.push(json::obj(f));
        }
    }
    out
}

fn name_ok(n: &str) -> bool {
    n.len() <= 96
        && n.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b':' | b'.'))
}

/// `commands/x.md`, `commands/dir/x.md` (as `dir:x`) and `skills/x/SKILL.md`.
fn command_files(dir: &Path) -> Vec<(String, PathBuf)> {
    let list = |d: &Path| -> Vec<PathBuf> {
        let mut v: Vec<PathBuf> = std::fs::read_dir(d)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .collect();
        v.sort();
        v
    };
    let stem = |p: &Path| p.file_stem().map(|s| s.to_string_lossy().into_owned());
    let is_md = |p: &Path| p.extension().is_some_and(|e| e == "md");
    let mut out = Vec::new();
    for p in list(&dir.join("commands")) {
        let Some(name) = stem(&p) else { continue };
        if is_md(&p) {
            out.push((name, p));
        } else if p.is_dir() {
            for q in list(&p).into_iter().filter(|q| is_md(q)) {
                if let Some(sub) = stem(&q) {
                    out.push((format!("{name}:{sub}"), q));
                }
            }
        }
    }
    for p in list(&dir.join("skills")) {
        let file = p.join("SKILL.md");
        if let Some(name) = p.file_name().filter(|_| file.is_file()) {
            out.push((name.to_string_lossy().into_owned(), file));
        }
    }
    out
}

/// The `---` block at the top of a command or skill; empty without one.
fn front_matter(path: &Path) -> Option<String> {
    let mut buf = Vec::new();
    File::open(path)
        .ok()?
        .take(8 << 10)
        .read_to_end(&mut buf)
        .ok()?;
    let text = String::from_utf8_lossy(&buf);
    let body = text.trim_start_matches('\u{feff}').strip_prefix("---");
    Some(
        body.and_then(|b| b.split("\n---").next())
            .unwrap_or("")
            .to_string(),
    )
}

// ponytail: `key: value` and folded blocks (`>`, `|`), not all of YAML
fn field<'a>(head: &'a str, key: &str) -> Option<&'a str> {
    let mut at = 0;
    for line in head.split_inclusive('\n') {
        at += line.len();
        if let Some(v) = line.strip_prefix(key).and_then(|r| r.strip_prefix(':')) {
            let v = v.trim();
            if !matches!(v, ">" | "|" | ">-" | "|-" | "") {
                return Some(v.trim_matches(['"', '\'']));
            }
            // the indented lines that follow
            let rest = &head[at..];
            let end = rest
                .split_inclusive('\n')
                .take_while(|l| l.starts_with([' ', '\t']) || l.trim().is_empty())
                .map(str::len)
                .sum();
            return Some(rest[..end].trim());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::claude_live::new_uuid;

    const NOW: i64 = 1_798_200_000_000; // 2026-12-25T12:00:00Z

    struct Tmp(PathBuf);
    impl Tmp {
        fn new() -> Tmp {
            let d = std::env::temp_dir().join(format!("chb-work-{}", new_uuid().unwrap()));
            std::fs::create_dir_all(&d).unwrap();
            Tmp(d)
        }
        fn write(&self, rel: &str, text: &str) -> PathBuf {
            let p = self.0.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, text).unwrap();
            p
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn call(id: &str, name: &str, input: &str) -> String {
        format!(
            r#"{{"type":"assistant","timestamp":"2026-12-25T11:00:00.000Z","message":{{"role":"assistant","content":[{{"type":"tool_use","id":"{id}","name":"{name}","input":{input}}}]}}}}"#
        )
    }
    fn result(id: &str, r: &str) -> String {
        format!(
            r#"{{"type":"user","timestamp":"2026-12-25T11:00:01.000Z","message":{{"role":"user","content":[{{"type":"tool_result","tool_use_id":"{id}","content":"ok"}}]}},"toolUseResult":{r}}}"#
        )
    }
    fn note(id: &str, status: &str) -> String {
        let text = format!(
            "<task-notification>\n<task-id>{id}</task-id>\n{status}<summary>s</summary>\n<result><task-id>m1</task-id><status>completed</status></result>\n</task-notification>"
        );
        format!(
            r#"{{"type":"queue-operation","operation":"enqueue","timestamp":"2026-12-25T11:30:00.000Z","content":{}}}"#,
            json::stringify(&json::s(&text))
        )
    }
    fn col<'a>(list: &'a [Json], key: &str) -> Vec<&'a str> {
        list.iter()
            .map(|x| json::get_str(x, key).unwrap_or("-"))
            .collect()
    }
    fn arr<'a>(v: &'a Json, key: &str) -> &'a [Json] {
        json::get(v, key).and_then(json::as_arr).unwrap()
    }

    #[test]
    fn tasks_and_schedules_follow_the_transcript() {
        let t = Tmp::new();
        let lines = [
            call(
                "t1",
                "Bash",
                r#"{"command":"npm run build","run_in_background":true}"#,
            ),
            result("t1", r#"{"stdout":"","backgroundTaskId":"b1"}"#),
            call(
                "t2",
                "Bash",
                r#"{"command":"x","description":"Watch the mail","run_in_background":true}"#,
            ),
            result("t2", r#"{"stdout":"","backgroundTaskId":"b2"}"#),
            call(
                "t3",
                "Monitor",
                r#"{"description":"Errors in the log","command":"tail"}"#,
            ),
            result("t3", r#"{"taskId":"m1","timeoutMs":0,"persistent":true}"#),
            // an event of the monitor, then the end of b1; its quoted result
            // names m1 and must not end it
            note("m1", ""),
            note("b1", "<status>failed</status>\n"),
            call(
                "t4",
                "Bash",
                r#"{"command":"sleep","run_in_background":true}"#,
            ),
            result("t4", r#"{"backgroundTaskId":"b3"}"#),
            call("t5", "TaskStop", r#"{"task_id":"b3"}"#),
            result("t5", r#"{"message":"ok","task_id":"b3"}"#),
            call(
                "c1",
                "CronCreate",
                r#"{"cron":"54 */3 * * *","prompt":"Resume check\nmore","recurring":true}"#,
            ),
            result(
                "c1",
                &format!(
                    r#"{{"id":"k1","humanSchedule":"x","recurring":true,"nextFireAt":{}}}"#,
                    NOW + 60_000
                ),
            ),
            call(
                "c2",
                "CronCreate",
                r#"{"cron":"1 1 1 1 *","prompt":"gone","recurring":true}"#,
            ),
            result("c2", r#"{"id":"k2","recurring":true}"#),
            call("c3", "CronDelete", r#"{"id":"k2"}"#),
            result("c3", r#"{"id":"k2"}"#),
            call(
                "c4",
                "CronCreate",
                r#"{"cron":"1 1 1 1 *","prompt":"past","recurring":false}"#,
            ),
            result(
                "c4",
                &format!(
                    r#"{{"id":"k3","recurring":false,"nextFireAt":{}}}"#,
                    NOW - 1
                ),
            ),
            call(
                "w1",
                "ScheduleWakeup",
                r#"{"delaySeconds":600,"reason":"watching CI"}"#,
            ),
            result("w1", &format!(r#"{{"scheduledFor":{}}}"#, NOW + 600_000)),
        ];
        let p = t.write("p/s.jsonl", &(lines.join("\n") + "\n"));
        let scan = Scan::of(&p);
        let tasks = scan.tasks(true, NOW);
        assert_eq!(col(&tasks, "id"), ["b2", "m1", "b1", "b3"]);
        assert_eq!(
            col(&tasks, "status"),
            ["running", "running", "failed", "stopped"]
        );
        assert_eq!(
            col(&tasks, "title")[..3],
            ["Watch the mail", "Errors in the log", "npm run build"]
        );
        let plans = scan.schedules(true, NOW);
        assert_eq!(col(&plans, "id"), ["k1", "wakeup"]);
        assert_eq!(col(&plans, "title"), ["Resume check more", "watching CI"]);
        // both live in the process: closed, nothing runs and nothing is planned
        assert!(!col(&scan.tasks(false, NOW), "status").contains(&"running"));
        assert!(scan.schedules(false, NOW).is_empty());
    }

    /// After a compaction Claude Code repeats what still runs; the full cron
    /// list replaces what was known.
    #[test]
    fn a_compaction_carries_tasks_and_schedules_over() {
        let t = Tmp::new();
        let lines = [
            call("c1", "CronCreate", r#"{"cron":"1 * * * *","prompt":"old"}"#),
            result("c1", r#"{"id":"k0","recurring":true}"#),
            r#"{"type":"attachment","timestamp":"2026-12-25T11:00:00.000Z","attachment":{"type":"task_status","taskId":"b9","taskType":"local_bash","description":"mail","status":"running"}}"#.into(),
            format!(r#"{{"type":"attachment","timestamp":"2026-12-25T11:00:00.000Z","attachment":{{"type":"session_cron_carry","tasks":[{{"id":"k1","cron":"*/5 * * * *","prompt":"p","createdAt":{NOW},"recurring":true,"maxAgeMs":1000}}]}}}}"#),
        ];
        let p = t.write("p/s.jsonl", &(lines.join("\n") + "\n"));
        let scan = Scan::of(&p);
        assert_eq!(col(&scan.tasks(true, NOW), "title"), ["mail"]);
        assert_eq!(col(&scan.schedules(true, NOW), "id"), ["k1"]);
        assert!(scan.schedules(true, NOW + 1000).is_empty(), "expired");
    }

    #[test]
    fn agents_hooks_and_commands_come_from_disk() {
        let t = Tmp::new();
        let p = t.write(
            "p/s.jsonl",
            &(note("a3", "<status>killed</status>\n") + "\n"),
        );
        let line = r#"{"type":"user","isSidechain":true,"uuid":"u1","timestamp":"2026-11-12T10:00:00.000Z","message":{"role":"user","content":"Find it"}}
{"type":"assistant","isSidechain":true,"uuid":"x1","timestamp":"2026-11-12T10:00:05.000Z","message":{"id":"m1","role":"assistant","content":[{"type":"text","text":"Found"}]}}
"#;
        for (rel, meta) in [
            (
                "a1",
                r#"{"agentType":"Explore","description":"Look around","finished":true,"model":"haiku"}"#,
            ),
            (
                "a2",
                r#"{"agentType":"claude","description":"Build","parentAgentId":"a1"}"#,
            ),
            ("a3", r#"{"agentType":"claude","description":"Killed"}"#),
            (
                "workflows/wf_1/a4",
                r#"{"agentType":"claude","description":"Step","finished":true,"workflowPhase":"Review"}"#,
            ),
        ] {
            let (dir, id) = rel.rsplit_once('/').map_or(("", rel), |(d, i)| (d, i));
            t.write(&format!("p/s/subagents/{dir}/agent-{id}.meta.json"), meta);
            t.write(&format!("p/s/subagents/{dir}/agent-{id}.jsonl"), line);
        }
        t.write("cfg/settings.json", r#"{"enabledPlugins":{"pl@m":true,"off@m":false},"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"python \"C:\\Users\\me\\guard.py\" --key sk-secret"}]}]}}"#);
        let plug = t.0.join("plug");
        let at = json::stringify(&json::s(&plug.to_string_lossy()));
        t.write("cfg/plugins/installed_plugins.json", &format!(r#"{{"version":2,"plugins":{{"pl@m":[{{"installPath":{at}}}],"off@m":[{{"installPath":{at}}}]}}}}"#));
        t.write(
            "plug/hooks/hooks.json",
            r#"{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node x/stop.mjs"}]}]}}"#,
        );
        t.write(
            "plug/skills/tidy/SKILL.md",
            "---\nname: tidy\ndescription: >\n  Cleans\n  up\nlicense: x\n---\nbody",
        );
        t.write(
            "cfg/skills/hidden/SKILL.md",
            "---\nuser-invocable: false\n---\n",
        );
        t.write(
            "work/.claude/commands/ship.md",
            "---\r\ndescription: \"Ship it\"\r\n---\r\n",
        );
        let s = Session {
            path: &p,
            cwd: &t.0.join("work"),
            config: &t.0.join("cfg"),
            open: true,
        };
        let now = crate::protocol::now_ms();
        let w = read(&s, now);
        let mut agents: Vec<_> = arr(&w, "agents").iter().collect();
        agents.sort_by_key(|a| json::get_str(a, "id").unwrap().to_string());
        let get = |i: usize, k: &str| json::get_str(agents[i], k);
        let status: Vec<_> = (0..4).map(|i| get(i, "status").unwrap()).collect();
        assert_eq!(status, ["done", "running", "stopped", "done"]);
        assert_eq!(
            (get(1, "parentId"), get(3, "group")),
            (Some("a1"), Some("Review"))
        );
        assert_eq!(
            json::get_i64(agents[0], "startedAt"),
            iso_ms("2026-11-12T10:00:00.000Z")
        );
        assert_eq!(json::get_i64(&w, "agentsTotal"), Some(4));
        // hooks: the script's name, never the command line
        assert_eq!(col(arr(&w, "hooks"), "runs"), ["guard.py", "stop.mjs"]);
        assert_eq!(col(arr(&w, "hooks"), "from"), ["user", "pl"]);
        assert!(!json::stringify(&w).contains("sk-secret"));
        assert_eq!(col(arr(&w, "commands"), "name"), ["ship", "pl:tidy"]);
        assert_eq!(
            col(arr(&w, "commands"), "description"),
            ["Ship it", "Cleans up"]
        );

        // one sub-agent's own conversation
        let a = agent_transcript(&p, "a4", "claude-1", "C:\\work", now).unwrap();
        assert_eq!(col(arr(&a, "items"), "text"), ["Find it", "Found"]);
        assert!(agent_transcript(&p, "nope", "claude-1", "C:\\work", now).is_err());
        assert!(!is_agent_id("../x") && !is_agent_id("") && is_agent_id("a1_b-2"));
    }

    /// A real session on this PC: `CHB_WORK_SESSION=<file.jsonl>`. Prints
    /// counts only.
    #[test]
    #[ignore]
    fn real_session() {
        let path = PathBuf::from(std::env::var("CHB_WORK_SESSION").unwrap());
        let cwd = PathBuf::from(std::env::var("CHB_WORK_CWD").unwrap());
        let config = path
            .parent()
            .and_then(Path::parent)
            .and_then(Path::parent)
            .unwrap();
        let s = Session {
            path: &path,
            cwd: &cwd,
            config,
            open: true,
        };
        let began = std::time::Instant::now();
        let scan = Scan::of(&path);
        println!("scan {} ms", began.elapsed().as_millis());
        let began = std::time::Instant::now();
        let _ = agents(&s, &scan.ended, 0);
        println!("agents {} ms", began.elapsed().as_millis());
        let began = std::time::Instant::now();
        let pl = plugins(&s);
        let _ = (hooks(&s, &pl), commands(&s, &pl));
        println!("hooks and commands {} ms", began.elapsed().as_millis());
        let began = std::time::Instant::now();
        let w = read(&s, crate::protocol::now_ms());
        println!(
            "{} ms, {} bytes",
            began.elapsed().as_millis(),
            json::stringify(&w).len()
        );
        for k in ["agents", "tasks", "schedules", "hooks", "commands"] {
            let list = arr(&w, k);
            let running = col(list, "status")
                .iter()
                .filter(|s| **s == "running")
                .count();
            println!("{k}: {} ({running} running)", list.len());
            if std::env::var_os("CHB_WORK_SHOW").is_some() {
                for x in list.iter().take(6) {
                    println!("   {}", json::stringify(x));
                }
            }
        }
    }
}
