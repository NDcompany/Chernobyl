//! ADR-027: which account an agent program is signed in to and how much of
//! its limits is used. The companion asks the program itself, the way its own
//! editor extension does, in a short-lived child of its own: no login file is
//! read, no prompt is sent, no session is made. The answer goes to the phone
//! that asked and is never journaled or logged.
//!
//! - Claude Code: `initialize` (account) and `get_usage` (limits)
//! - Codex: `account/read` and `account/rateLimits/read`
//! - Antigravity: `agy usage --json` (limits only; it names no account)

use crate::claude_history::iso_ms;
use crate::json::{self, Json};
use crate::protocol::now_ms;
use crate::runtime_io::{ChildEvent, ChildIo, child_env, show_format_chars};
use std::path::Path;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

/// Two round trips and a cold start; measured at 2 to 4 s.
const ASK_TIMEOUT: Duration = Duration::from_secs(30);
const TEXT_MAX: usize = 120;
const LIMITS_MAX: usize = 12;

/// One limit: how much of it is used, 0 to 100, and when it starts again.
#[derive(Debug, Clone, PartialEq)]
pub struct Limit {
    pub label: String,
    pub used_percent: f64,
    pub resets_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Account {
    pub email: Option<String>,
    pub organization: Option<String>,
    pub plan: Option<String>,
    pub limits: Vec<Limit>,
}

impl Account {
    fn fields(&self) -> Vec<(&'static str, Json)> {
        let mut out = Vec::new();
        for (key, value) in [
            ("email", &self.email),
            ("organization", &self.organization),
            ("plan", &self.plan),
        ] {
            if let Some(v) = value {
                out.push((key, json::s(v)));
            }
        }
        let limits = self.limits.iter().map(|l| {
            let mut f = vec![
                ("label", json::s(&l.label)),
                ("usedPercent", Json::Float(l.used_percent)),
            ];
            if let Some(at) = l.resets_at {
                f.push(("resetsAt", Json::Int(at)));
            }
            json::obj(f)
        });
        out.push(("limits", Json::Arr(limits.collect())));
        out
    }
}

/// One entry of `accounts_result`: what an agent answered, or why not.
/// `sign_ins` only from a program whose sign-in can be switched (ADR-034).
pub fn entry(
    agent_id: &str,
    answer: Result<Account, String>,
    sign_ins: Option<Vec<crate::signins::SignIn>>,
) -> Json {
    let mut fields = vec![
        ("agentId", json::s(agent_id)),
        ("asOf", Json::Int(now_ms())),
    ];
    match &answer {
        Ok(a) => fields.extend(a.fields()),
        Err(e) => {
            fields.push(("limits", Json::Arr(Vec::new())));
            fields.push(("error", json::s(&clip(e))));
        }
    }
    if let Some(list) = sign_ins {
        fields.push(("signIns", crate::signins::to_json(&list)));
    }
    json::obj(fields)
}

fn clip(s: &str) -> String {
    show_format_chars(s).chars().take(TEXT_MAX).collect()
}

fn text(v: &Json, key: &str) -> Option<String> {
    json::get_str(v, key)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(clip)
}

fn percent(v: f64) -> f64 {
    if v.is_finite() {
        (v.clamp(0.0, 100.0) * 10.0).round() / 10.0
    } else {
        0.0
    }
}

/// `free` -> `Free`, `self_serve_business` -> `Self serve business`.
fn words(s: &str) -> String {
    let s = s.replace('_', " ");
    let mut c = s.chars();
    c.next()
        .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
        .unwrap_or_default()
}

/* ------------------------------------------------------------------ */
/* Asking                                                              */
/* ------------------------------------------------------------------ */

/// Reads frames until `on` returns a result, the child ends or time is up.
fn talk<T>(
    io: &ChildIo,
    rx: &Receiver<ChildEvent>,
    mut on: impl FnMut(&Json, &ChildIo) -> Result<Option<T>, String>,
) -> Result<T, String> {
    let deadline = Instant::now() + ASK_TIMEOUT;
    loop {
        match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(ChildEvent::Line(line)) => {
                if let Ok(v) = json::parse(&line)
                    && let Some(done) = on(&v, io)?
                {
                    return Ok(done);
                }
            }
            Ok(ChildEvent::Skipped(_)) => {}
            Ok(ChildEvent::Exit(_)) | Err(RecvTimeoutError::Disconnected) => {
                return Err("it stopped before it answered".into());
            }
            Err(RecvTimeoutError::Timeout) => return Err("it did not answer in time".into()),
        }
    }
}

fn send(io: &ChildIo, line: &str) -> Result<(), String> {
    io.try_send(line.to_string()).map_err(str::to_string)
}

/// Hooks and MCP servers stay off: this child only answers two questions.
const CLAUDE_ARGS: &[&str] = &[
    "-p",
    "--output-format",
    "stream-json",
    "--input-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--strict-mcp-config",
    "--settings",
    r#"{"disableAllHooks":true}"#,
];

pub fn ask_claude(binary: &Path) -> Result<Account, String> {
    let env = crate::claude_live::spawn_env(std::env::vars_os());
    let (io, rx) = ChildIo::spawn(binary, CLAUDE_ARGS, &std::env::temp_dir(), &env)
        .map_err(|e| format!("Claude Code did not start: {e}"))?;
    claude_over(&io, &rx)
}

fn claude_over(io: &ChildIo, rx: &Receiver<ChildEvent>) -> Result<Account, String> {
    send(
        io,
        r#"{"type":"control_request","request_id":"who","request":{"subtype":"initialize","hooks":null}}"#,
    )?;
    let mut account = Account::default();
    talk(io, rx, |v, io| {
        if json::get_str(v, "type") != Some("control_response") {
            return Ok(None);
        }
        let Some(r) = json::get(v, "response") else {
            return Ok(None);
        };
        let body = json::get(r, "response");
        match json::get_str(r, "request_id") {
            Some("who") => {
                if let Some(a) = body.and_then(|b| json::get(b, "account")) {
                    account.email = text(a, "email");
                    account.organization = text(a, "organization");
                    account.plan = text(a, "subscriptionType");
                }
                send(
                    io,
                    r#"{"type":"control_request","request_id":"use","request":{"subtype":"get_usage","skip_behaviors":true}}"#,
                )?;
                Ok(None)
            }
            Some("use") => {
                // an older Claude Code does not know the request: the account
                // is still worth showing
                if let Some(l) = body.and_then(|b| json::get(b, "rate_limits")) {
                    account.limits = claude_limits(l);
                }
                Ok(Some(std::mem::take(&mut account)))
            }
            _ => Ok(None),
        }
    })
}

fn claude_limits(l: &Json) -> Vec<Limit> {
    let resets = |v: &Json| json::get_str(v, "resets_at").and_then(iso_ms);
    let listed: Vec<Limit> = json::get(l, "limits")
        .and_then(json::as_arr)
        .into_iter()
        .flatten()
        .filter_map(|x| {
            let used = json::get(x, "percent").and_then(json::as_f64)?;
            let window = match json::get_str(x, "group")? {
                "session" => "5 hours".to_string(),
                "weekly" => "7 days".to_string(),
                other => words(other),
            };
            // a limit of its own for one model
            let model = json::get(x, "scope")
                .and_then(|s| json::get(s, "model"))
                .and_then(|m| text(m, "display_name"));
            Some(Limit {
                label: model.map_or(window.clone(), |m| format!("{window}, {m}")),
                used_percent: percent(used),
                resets_at: resets(x),
            })
        })
        .take(LIMITS_MAX)
        .collect();
    if !listed.is_empty() {
        return listed;
    }
    [("five_hour", "5 hours"), ("seven_day", "7 days")]
        .into_iter()
        .filter_map(|(key, label)| {
            let w = json::get(l, key)?;
            Some(Limit {
                label: label.into(),
                used_percent: percent(json::get(w, "utilization").and_then(json::as_f64)?),
                resets_at: resets(w),
            })
        })
        .collect()
}

pub fn ask_codex(binary: &Path, argv: &[String]) -> Result<Account, String> {
    let env = child_env(std::env::vars_os(), &[]);
    let (io, rx) = ChildIo::spawn(binary, argv, &std::env::temp_dir(), &env)
        .map_err(|e| format!("Codex did not start: {e}"))?;
    codex_over(&io, &rx)
}

fn codex_over(io: &ChildIo, rx: &Receiver<ChildEvent>) -> Result<Account, String> {
    send(
        io,
        r#"{"id":1,"method":"initialize","params":{"clientInfo":{"name":"chernobyl","title":"CHERNOBYL","version":"0"}}}"#,
    )?;
    let mut account = Account::default();
    talk(io, rx, |v, io| {
        let result = json::get(v, "result");
        match json::get_i64(v, "id") {
            Some(1) => {
                send(io, r#"{"method":"initialized"}"#)?;
                send(
                    io,
                    r#"{"id":2,"method":"account/read","params":{"refreshToken":false}}"#,
                )?;
                Ok(None)
            }
            Some(2) => {
                let Some(a) = result
                    .and_then(|r| json::get(r, "account"))
                    .filter(|a| !matches!(a, Json::Null))
                else {
                    return Err("Codex is not signed in on this computer".into());
                };
                if json::get_str(a, "type") != Some("chatgpt") {
                    // an API key or a cloud account has no plan limits
                    account.plan = Some("API key".into());
                    return Ok(Some(std::mem::take(&mut account)));
                }
                account.email = text(a, "email");
                account.organization = text(a, "workspaceName");
                account.plan =
                    json::get_str(a, "planType").map(|p| clip(&format!("ChatGPT {}", words(p))));
                send(io, r#"{"id":3,"method":"account/rateLimits/read"}"#)?;
                Ok(None)
            }
            Some(3) => {
                if let Some(l) = result.and_then(|r| json::get(r, "rateLimits")) {
                    account.limits = ["primary", "secondary"]
                        .iter()
                        .filter_map(|k| codex_limit(json::get(l, k)?))
                        .collect();
                }
                Ok(Some(std::mem::take(&mut account)))
            }
            _ => Ok(None),
        }
    })
}

fn codex_limit(w: &Json) -> Option<Limit> {
    let used = json::get(w, "usedPercent").and_then(json::as_f64)?;
    let label = match json::get_i64(w, "windowDurationMins") {
        Some(m) if m >= 2880 && m % 1440 == 0 => format!("{} days", m / 1440),
        Some(1440) => "1 day".into(),
        Some(m) if m >= 120 => format!("{} hours", m / 60),
        Some(m) if m > 0 => format!("{m} minutes"),
        _ => "Limit".into(),
    };
    Some(Limit {
        label,
        used_percent: percent(used),
        resets_at: json::get_i64(w, "resetsAt").map(|s| s.saturating_mul(1000)),
    })
}

pub fn ask_agy(binary: &Path) -> Result<Account, String> {
    let env = child_env(std::env::vars_os(), &[]);
    let (io, rx) = ChildIo::spawn(binary, &["usage", "--json"], &std::env::temp_dir(), &env)
        .map_err(|e| format!("Antigravity did not start: {e}"))?;
    io.close_stdin();
    talk(&io, &rx, |v, _| Ok(agy_account(v)))
}

fn agy_account(v: &Json) -> Option<Account> {
    let groups = json::get(v, "command")
        .and_then(|c| json::get(c, "data"))
        .and_then(|d| json::get(d, "groups"))
        .and_then(json::as_arr)?;
    let mut limits = Vec::new();
    for g in groups {
        let name = text(g, "name");
        for b in json::get(g, "buckets")
            .and_then(json::as_arr)
            .into_iter()
            .flatten()
        {
            // a switched-off window counts nothing at the moment
            if json::get_bool(b, "disabled") == Some(true) {
                continue;
            }
            let Some(left) = json::get(b, "remaining_fraction").and_then(json::as_f64) else {
                continue;
            };
            let window = match json::get_str(b, "window") {
                Some("weekly") => "7 days".to_string(),
                Some("5h") => "5 hours".to_string(),
                Some(other) => clip(&words(other)),
                None => "Limit".to_string(),
            };
            limits.push(Limit {
                label: name
                    .as_ref()
                    .map_or(window.clone(), |n| format!("{window}, {n}")),
                used_percent: percent((1.0 - left) * 100.0),
                resets_at: json::get_str(b, "reset_time").and_then(iso_ms),
            });
        }
    }
    limits.truncate(LIMITS_MAX);
    Some(Account {
        limits,
        ..Account::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};

    /// Runs `ask` against a scripted peer: each line it reads gets the next
    /// reply (an empty one says nothing).
    fn scripted(
        replies: &'static [&'static str],
        ask: fn(&ChildIo, &Receiver<ChildEvent>) -> Result<Account, String>,
    ) -> Result<Account, String> {
        let (out_r, mut out_w) = std::io::pipe().unwrap();
        let (in_r, in_w) = std::io::pipe().unwrap();
        let (io, rx) = ChildIo::from_pipes(out_r, in_w).unwrap();
        let peer = std::thread::spawn(move || {
            let mut lines = BufReader::new(in_r).lines();
            for r in replies {
                if lines.next().is_none() {
                    return;
                }
                if !r.is_empty() {
                    writeln!(out_w, "{r}").unwrap();
                }
            }
        });
        let got = ask(&io, &rx);
        peer.join().unwrap();
        got
    }

    #[test]
    fn claude_answers_with_account_and_limits() {
        let a = scripted(
            &[
                r#"{"type":"control_response","response":{"subtype":"success","request_id":"who","response":{"account":{"email":"a@example.com","organization":"Example","subscriptionType":"Claude Team"}}}}"#,
                r#"{"type":"control_response","response":{"subtype":"success","request_id":"use","response":{"rate_limits":{"five_hour":{"utilization":65},"limits":[{"kind":"session","group":"session","percent":65,"resets_at":"2026-12-24T22:10:00+00:00","scope":null},{"kind":"weekly_all","group":"weekly","percent":26,"resets_at":"2026-12-31T12:00:00+00:00","scope":null},{"kind":"weekly_scoped","group":"weekly","percent":0,"resets_at":null,"scope":{"model":{"display_name":"Fable"}}}]}}}}"#,
            ],
            claude_over,
        )
        .unwrap();
        assert_eq!(a.email.as_deref(), Some("a@example.com"));
        assert_eq!(a.plan.as_deref(), Some("Claude Team"));
        let labels: Vec<_> = a
            .limits
            .iter()
            .map(|l| (l.label.as_str(), l.used_percent))
            .collect();
        assert_eq!(
            labels,
            [("5 hours", 65.0), ("7 days", 26.0), ("7 days, Fable", 0.0)]
        );
        assert_eq!(a.limits[0].resets_at, iso_ms("2026-12-24T22:10:00Z"));
        assert_eq!(a.limits[2].resets_at, None);
    }

    /// An older Claude Code refuses `get_usage`: the account still shows.
    #[test]
    fn claude_without_usage_still_names_the_account() {
        let a = scripted(
            &[
                r#"{"type":"control_response","response":{"subtype":"success","request_id":"who","response":{"account":{"email":"a@example.com"}}}}"#,
                r#"{"type":"control_response","response":{"subtype":"error","request_id":"use","error":"unknown"}}"#,
            ],
            claude_over,
        )
        .unwrap();
        assert_eq!(a.email.as_deref(), Some("a@example.com"));
        assert!(a.limits.is_empty());
    }

    #[test]
    fn codex_answers_with_account_and_limits() {
        // the second line it reads is the `initialized` note, which gets no reply
        let a = scripted(
            &[
                r#"{"id":1,"result":{}}"#,
                "",
                r#"{"id":2,"result":{"account":{"type":"chatgpt","email":"c@example.com","planType":"free","workspaceName":null}}}"#,
                r#"{"id":3,"result":{"rateLimits":{"primary":{"usedPercent":12,"windowDurationMins":300,"resetsAt":1800691554},"secondary":{"usedPercent":3,"windowDurationMins":43200,"resetsAt":null}}}}"#,
            ],
            codex_over,
        )
        .unwrap();
        assert_eq!(a.plan.as_deref(), Some("ChatGPT Free"));
        assert_eq!(a.organization, None);
        assert_eq!(a.limits[0].label, "5 hours");
        assert_eq!(a.limits[0].resets_at, Some(1_800_691_554_000));
        assert_eq!(a.limits[1].label, "30 days");
    }

    #[test]
    fn codex_signed_out_says_so() {
        let e = scripted(
            &[
                r#"{"id":1,"result":{}}"#,
                "",
                r#"{"id":2,"result":{"account":null}}"#,
            ],
            codex_over,
        )
        .unwrap_err();
        assert!(e.contains("not signed in"), "{e}");
    }

    #[test]
    fn agy_counts_what_is_used_and_skips_a_window_that_is_off() {
        let v = json::parse(r#"{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"window":"weekly","remaining_fraction":0.25,"reset_time":"2026-12-29T07:01:43Z"},{"window":"5h","disabled":true,"remaining_fraction":1}]}]}}}"#).unwrap();
        let a = agy_account(&v).unwrap();
        assert_eq!(a.limits.len(), 1);
        assert_eq!(a.limits[0].label, "7 days, Gemini Models");
        assert_eq!(a.limits[0].used_percent, 75.0);
        assert!(a.limits[0].resets_at.is_some());
    }

    #[test]
    fn a_child_that_dies_is_an_error_not_a_hang() {
        let e = scripted(&[""], claude_over).unwrap_err();
        assert!(e.contains("stopped"), "{e}");
        let shown = json::stringify(&entry("x", Err(e), None));
        assert!(shown.contains(r#""limits":[]"#) && shown.contains(r#""error":"#));
    }

    /// Asks the programs on this computer. `cargo test live_accounts -- --ignored --nocapture`
    #[test]
    #[ignore = "starts the real agent programs"]
    fn live_accounts() {
        let env = |k: &str| std::env::var_os(k);
        let claude = crate::claude_live::resolve_binary(
            None,
            env("USERPROFILE").as_deref(),
            env("PATH").as_deref(),
        );
        // nothing about the account itself in the output
        let show = |name: &str, a: Result<Account, String>| match a {
            Ok(_) => println!("{name}: read"),
            Err(_) => println!("{name}: not read"),
        };
        show("claude", claude.and_then(|b| ask_claude(&b)));
        let codex = crate::codex::find_codex(
            env("PATH").as_deref(),
            env("LOCALAPPDATA").map(std::path::PathBuf::from).as_deref(),
        );
        show(
            "codex",
            codex.and_then(|b| ask_codex(&b, &["app-server".into()])),
        );
        let agy = env("LOCALAPPDATA")
            .map(|d| Path::new(&d).join(r"agy\bin\agy.exe"))
            .unwrap();
        show("agy", ask_agy(&agy));
    }
}
