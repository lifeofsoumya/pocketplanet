//! Notifications in the notch.
//!
//! macOS has no API for reading other apps' notifications, so this reads
//! Notification Center's own database (which needs Full Disk Access). macOS
//! writes each notification there about five seconds after it arrives; we
//! watch the folder with FSEvents and pick up rows we haven't seen yet.
//!
//! Coding agents in the terminal (Claude Code, Codex) have no app to post
//! notifications from, so they reach us through their hooks instead: a tiny
//! script (installed from Settings) drops each hook event as a JSON file into
//! our data folder, and the same watcher picks it up.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Cursor, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use notify::{RecursiveMode, Watcher};
use regex::Regex;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::macos;
use crate::store::{self, Settings};

pub const CLAUDE_DESKTOP_ID: &str = "com.anthropic.claudefordesktop";

/// Seconds between the Unix epoch and Core Foundation's (2001-01-01).
const CF_EPOCH_OFFSET: f64 = 978_307_200.0;
/// Only rows delivered this recently are considered at all.
const LOOKBACK_SECS: f64 = 300.0;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notice {
    pub id: String,
    /// "app" (mirrored from Notification Center), "claude" (the Claude
    /// desktop app), or a coding agent's hook event: "claude-code" or "codex".
    pub kind: &'static str,
    pub bundle_id: String,
    pub app_name: String,
    pub app_path: Option<String>,
    pub title: String,
    pub subtitle: String,
    pub body: String,
    /// Groups follow-ups from the same conversation into one card.
    pub thread: String,
    /// For coding agents: "done" or "input".
    pub status: Option<&'static str>,
    pub icon_data_url: Option<String>,
    pub date_ms: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationStatus {
    /// "granted", "denied" or "unknown" (not checked yet).
    pub access: &'static str,
    pub hooks_installed: bool,
    pub codex_hooks_installed: bool,
    /// Codex CLI has been used on this Mac (~/.codex exists).
    pub codex_available: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownApp {
    pub bundle_id: String,
    pub name: String,
    pub icon_data_url: Option<String>,
    pub enabled: bool,
}

const ACCESS_UNKNOWN: u8 = 0;
const ACCESS_GRANTED: u8 = 1;
const ACCESS_DENIED: u8 = 2;
static ACCESS: AtomicU8 = AtomicU8::new(ACCESS_UNKNOWN);

pub fn status() -> NotificationStatus {
    NotificationStatus {
        access: match ACCESS.load(Ordering::SeqCst) {
            ACCESS_GRANTED => "granted",
            ACCESS_DENIED => "denied",
            _ => "unknown",
        },
        hooks_installed: Agent::Claude.installed(),
        codex_hooks_installed: Agent::Codex.installed(),
        codex_available: home().join(".codex").is_dir(),
    }
}

fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default()
}

fn db_path() -> PathBuf {
    home().join("Library/Group Containers/group.com.apple.usernoted/db2/db")
}

fn events_dir() -> PathBuf {
    store::data_dir().join("events")
}

/// Chrome and Brave post website notifications from a helper bundle inside
/// the browser; show (and allow-list) them as the browser itself.
pub fn normalize_bundle_id(id: &str) -> String {
    let id = id.to_lowercase();
    match id.strip_suffix(".framework.alertnotificationservice") {
        Some(browser) => browser.to_string(),
        None => id,
    }
}

fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

// ---------------------------------------------------------------------------
// App names and icons (AppKit, so always resolved on the main thread)
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct AppInfo {
    name: String,
    path: Option<String>,
    icon: Option<String>,
}

static APP_INFO: OnceLock<Mutex<HashMap<String, AppInfo>>> = OnceLock::new();

/// Must be called on the main thread.
fn app_info_main(bundle_id: &str) -> AppInfo {
    let cache = APP_INFO.get_or_init(Default::default);
    if let Some(info) = cache.lock().unwrap().get(bundle_id) {
        return info.clone();
    }
    let path = macos::app_path_for_bundle_id(bundle_id);
    let info = AppInfo {
        name: path.as_deref().map(macos::display_name).unwrap_or_else(|| bundle_id.to_string()),
        icon: path.as_deref().and_then(|p| macos::icon_data_url(p, 40.0)),
        path,
    };
    cache.lock().unwrap().insert(bundle_id.to_string(), info.clone());
    info
}

fn app_info(app: &AppHandle, bundle_id: &str) -> AppInfo {
    if macos::is_main_thread() {
        return app_info_main(bundle_id);
    }
    let (tx, rx) = mpsc::channel();
    let id = bundle_id.to_string();
    if app.run_on_main_thread(move || { let _ = tx.send(app_info_main(&id)); }).is_ok() {
        if let Ok(info) = rx.recv_timeout(Duration::from_secs(3)) {
            return info;
        }
    }
    AppInfo { name: bundle_id.to_string(), path: None, icon: None }
}

/// Apps for the Settings list: everything Notification Center knows about
/// that is an installed app, plus our defaults. Runs on the main thread.
pub fn known_apps(settings: &Settings) -> Vec<KnownApp> {
    let mut ids: Vec<String> = store::DEFAULT_NOTIFICATION_APPS.iter().map(|s| s.to_string()).collect();
    if let Ok(conn) = open_db() {
        if let Ok(mut stmt) = conn.prepare("SELECT identifier FROM app") {
            if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                ids.extend(rows.flatten().map(|s| normalize_bundle_id(&s)));
            }
        }
    }
    ids.extend(settings.notification_apps.iter().cloned());

    let own_id = "com.pocketplanet.app";
    let mut seen = HashSet::new();
    let mut apps: Vec<KnownApp> = ids
        .into_iter()
        .filter(|id| !id.starts_with('_') && id != own_id && seen.insert(id.clone()))
        .filter_map(|id| {
            let info = app_info_main(&id);
            // Background helpers and system services have no app to show.
            let path = info.path.as_deref()?;
            if path.contains("/Library/CoreServices/") || path.contains("/System/Library/PrivateFrameworks/") {
                return None;
            }
            Some(KnownApp {
                enabled: settings.notification_apps.contains(&id),
                bundle_id: id,
                name: info.name,
                icon_data_url: info.icon,
            })
        })
        .collect();
    apps.sort_by(|a, b| b.enabled.cmp(&a.enabled).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    apps
}

// ---------------------------------------------------------------------------
// One-time codes and transactional messages
// ---------------------------------------------------------------------------

struct Filters {
    otp: Vec<Regex>,
    bank: Regex,
    delivery: Regex,
    money: Regex,
    money_context: Regex,
    sms_sender: Regex,
}

fn filters() -> &'static Filters {
    static F: OnceLock<Filters> = OnceLock::new();
    F.get_or_init(|| Filters {
        otp: vec![
            Regex::new(r"(?i)\b(otp|one[\s-]?time[\s-]?(password|passcode|code|pin)|verification\s+code|security\s+code|auth(entication|orization)?\s+code|log[\s-]?in\s+code|sign[\s-]?in\s+code|confirmation\s+code|passcode|2fa|two[\s-]factor|do\s+not\s+share|don'?t\s+share)\b").unwrap(),
            Regex::new(r"(?i)\bcode\b\D{0,25}\b\d{4,8}\b").unwrap(),
            Regex::new(r"(?i)\b\d{4,8}\b\D{0,25}\b(is\s+your|code)\b").unwrap(),
            Regex::new(r"\bG-\d{6}\b").unwrap(),
        ],
        bank: Regex::new(r"(?i)\b(debited|credited|a/c|acct|txn|upi|neft|imps|rtgs|avl\.?\s*bal|available\s+balance|account\s+(no|number|ending|xx)|card\s+(ending|xx)|withdrawn|emi)\b").unwrap(),
        delivery: Regex::new(r"(?i)\b(out\s+for\s+delivery|(order|package|parcel|shipment)\b.{0,40}\b(placed|confirmed|shipped|dispatched|delivered|arriving)|tracking\s+(id|number|no)|awb)\b").unwrap(),
        money: Regex::new(r"(?i)(₹|\brs\.?|\binr|\busd|\$)\s?\d[\d,]*(\.\d+)?").unwrap(),
        money_context: Regex::new(r"(?i)\b(paid|payment|received|refund(ed)?|cashback|bill|due|invoice|receipt|order|spent|charged|purchase)\b").unwrap(),
        // Indian DLT headers (AX-HDFCBK, VM-AMAZON-S) and short codes: always
        // businesses, never people.
        sms_sender: Regex::new(r"^([A-Z]{2}-[A-Z0-9]{3,9}(-[A-Z])?|\+?\d{3,6})$").unwrap(),
    })
}

pub fn is_sensitive(title: &str, subtitle: &str, body: &str) -> bool {
    let f = filters();
    if f.sms_sender.is_match(title.trim()) {
        return true;
    }
    let text = format!("{title}\n{subtitle}\n{body}");
    f.otp.iter().any(|r| r.is_match(&text))
        || f.bank.is_match(&text)
        || f.delivery.is_match(&text)
        || (f.money.is_match(&text) && f.money_context.is_match(&text))
}

// ---------------------------------------------------------------------------
// Notification Center database
// ---------------------------------------------------------------------------

fn open_db() -> rusqlite::Result<Connection> {
    Connection::open_with_flags(
        db_path(),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
}

struct RawRecord {
    bundle_id: String,
    title: String,
    subtitle: String,
    body: String,
    thread: String,
}

fn parse_record(bundle_id: String, data: &[u8]) -> Option<RawRecord> {
    let value = plist::Value::from_reader(Cursor::new(data)).ok()?;
    let req = value.as_dictionary()?.get("req")?.as_dictionary()?;
    let field = |k: &str| req.get(k).and_then(|v| v.as_string()).unwrap_or("").trim().to_string();
    Some(RawRecord {
        bundle_id,
        title: field("titl"),
        subtitle: field("subt"),
        body: field("body"),
        thread: field("thre"),
    })
}

#[derive(Default)]
struct DbWatch {
    conn: Option<Connection>,
    /// uuids of rows inside the lookback window that were already handled.
    seen: HashSet<Vec<u8>>,
    /// The first successful read only learns what's already there.
    primed: bool,
}

impl DbWatch {
    fn poll(&mut self) -> Vec<RawRecord> {
        if self.conn.is_none() {
            match open_db() {
                Ok(c) => self.conn = Some(c),
                Err(_) => {
                    ACCESS.store(ACCESS_DENIED, Ordering::SeqCst);
                    return Vec::new();
                }
            }
        }
        let since = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0)
            - CF_EPOCH_OFFSET
            - LOOKBACK_SECS;
        let rows: rusqlite::Result<Vec<(Vec<u8>, String, Vec<u8>)>> = (|| {
            let conn = self.conn.as_ref().unwrap();
            let mut stmt = conn.prepare_cached(
                "SELECT r.uuid, a.identifier, r.data FROM record r JOIN app a ON a.app_id = r.app_id \
                 WHERE COALESCE(r.delivered_date, r.request_date, 0) > ?1 ORDER BY r.rec_id",
            )?;
            let rows = stmt.query_map([since], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            rows.collect()
        })();
        let rows = match rows {
            Ok(rows) => rows,
            Err(e) => {
                // No Full Disk Access shows up here (the open itself is lazy).
                // Anything else (a busy database) just gets retried next time.
                let msg = e.to_string();
                if ACCESS.load(Ordering::SeqCst) != ACCESS_DENIED {
                    eprintln!("[notifications] can't read Notification Center: {msg}");
                }
                if msg.contains("unable to open") || msg.contains("authorization") || msg.contains("not authorized") {
                    ACCESS.store(ACCESS_DENIED, Ordering::SeqCst);
                }
                self.conn = None;
                return Vec::new();
            }
        };
        ACCESS.store(ACCESS_GRANTED, Ordering::SeqCst);

        let mut fresh = Vec::new();
        let mut window = HashSet::with_capacity(rows.len());
        for (uuid, bundle_id, data) in rows {
            if !self.seen.contains(&uuid) && self.primed {
                if let Some(rec) = parse_record(normalize_bundle_id(&bundle_id), &data) {
                    fresh.push(rec);
                }
            }
            window.insert(uuid);
        }
        self.seen = window;
        self.primed = true;
        fresh
    }
}

fn notice_from_record(app: &AppHandle, rec: RawRecord) -> Notice {
    let info = app_info(app, &rec.bundle_id);
    Notice {
        id: store::new_id(),
        kind: if rec.bundle_id == CLAUDE_DESKTOP_ID { "claude" } else { "app" },
        app_name: info.name,
        app_path: info.path,
        icon_data_url: info.icon,
        thread: if rec.thread.is_empty() { rec.title.clone() } else { rec.thread },
        bundle_id: rec.bundle_id,
        title: rec.title,
        subtitle: rec.subtitle,
        body: rec.body,
        status: None,
        date_ms: now_ms(),
    }
}

// ---------------------------------------------------------------------------
// Claude Code hook events
// ---------------------------------------------------------------------------

/// Squash markdown and whitespace, and keep it to a couple of lines.
fn clean_snippet(text: &str) -> Option<String> {
    let clean: String = text.replace(['*', '`', '#'], "").split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.is_empty() {
        return None;
    }
    Some(if clean.chars().count() > 180 {
        format!("{}…", clean.chars().take(180).collect::<String>().trim_end())
    } else {
        clean
    })
}

/// The latest text Claude wrote, from the end of the session transcript.
fn last_assistant_text(transcript: &str) -> Option<String> {
    let mut file = fs::File::open(transcript).ok()?;
    let len = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(256 * 1024))).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    let tail = String::from_utf8_lossy(&bytes);
    for line in tail.lines().rev() {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        if v.get("type").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        let Some(blocks) = v.pointer("/message/content").and_then(Value::as_array) else { continue };
        let text: Vec<&str> = blocks
            .iter()
            .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|b| b.get("text").and_then(Value::as_str))
            .collect();
        if let Some(snippet) = clean_snippet(&text.join(" ")) {
            return Some(snippet);
        }
    }
    None
}

fn notice_from_hook(app: &AppHandle, agent: Agent, event: &Value) -> Option<Notice> {
    let name = event.get("hook_event_name").and_then(Value::as_str)?;
    let str_field = |k: &str| event.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
    let project = Path::new(&str_field("cwd"))
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let session = str_field("session_id");

    let (status, body) = match (agent, name) {
        (_, "Stop") => {
            // Codex hands us its last message; Claude Code a transcript to read.
            let text = clean_snippet(&str_field("last_assistant_message"))
                .or_else(|| last_assistant_text(&str_field("transcript_path")))
                .unwrap_or_else(|| "Finished and ready for you".to_string());
            ("done", text)
        }
        (Agent::Claude, "Notification") => {
            let message = str_field("message");
            // The "still waiting" reminder repeats what Stop already said.
            if message.is_empty() || message.to_lowercase().contains("waiting for your input") {
                return None;
            }
            ("input", message)
        }
        (Agent::Codex, "PermissionRequest") => {
            let tool = str_field("tool_name");
            let what = if tool.is_empty() { "continue".to_string() } else { format!("use {tool}") };
            ("input", format!("Codex needs your permission to {what}"))
        }
        _ => return None,
    };

    // Claude Code wears the Claude app's icon when it's installed; Codex has
    // no app here, so the card draws its own.
    let icon = match agent {
        Agent::Claude => app_info(app, CLAUDE_DESKTOP_ID).icon,
        Agent::Codex => None,
    };
    Some(Notice {
        id: store::new_id(),
        kind: agent.kind(),
        bundle_id: String::new(),
        app_name: agent.label().into(),
        app_path: None,
        title: agent.label().into(),
        subtitle: project,
        body,
        thread: format!("{}:{session}", agent.kind()),
        status: Some(status),
        icon_data_url: icon,
        date_ms: now_ms(),
    })
}

/// Hook events waiting in our folder, oldest first. The file name says which
/// agent wrote it: `.event.XXXXXX.<agent>.json`.
fn take_events(dir: &Path) -> Vec<(Agent, Value)> {
    let Ok(entries) = fs::read_dir(dir) else { return Vec::new() };
    let mut files: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .map(|p| (fs::metadata(&p).and_then(|m| m.modified()).unwrap_or(UNIX_EPOCH), p))
        .collect();
    files.sort();
    files
        .into_iter()
        .filter_map(|(_, path)| {
            let raw = fs::read_to_string(&path).ok();
            let _ = fs::remove_file(&path);
            let name = path.file_name()?.to_string_lossy().into_owned();
            let agent = if name.ends_with(".codex.json") { Agent::Codex } else { Agent::Claude };
            Some((agent, serde_json::from_str(&raw?).ok()?))
        })
        .collect()
}

/// Events left over from while the app wasn't running are stale.
fn clear_events(dir: &Path) {
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let _ = fs::remove_file(e.path());
        }
    }
}

// ---------------------------------------------------------------------------
// The watcher
// ---------------------------------------------------------------------------

/// What the database files looked like at the last read. SQLite appends to
/// the WAL on every write, so a changed size or mtime means new rows.
fn db_fingerprint() -> Option<(SystemTime, u64, SystemTime, u64)> {
    let db = db_path();
    let wal = db.with_file_name("db-wal");
    let a = fs::metadata(&db).ok()?;
    let b = fs::metadata(&wal).ok();
    Some((
        a.modified().ok()?,
        a.len(),
        b.as_ref().and_then(|m| m.modified().ok()).unwrap_or(UNIX_EPOCH),
        b.map(|m| m.len()).unwrap_or(0),
    ))
}

pub fn start(
    app: AppHandle,
    settings: impl Fn() -> Settings + Send + 'static,
    emit: impl Fn(Notice) + Send + 'static,
) {
    thread::spawn(move || {
        let events = events_dir();
        let _ = fs::create_dir_all(&events);
        clear_events(&events);
        // Rewritten every launch so installed hooks always run the current script.
        if let Err(e) = write_hook_script() {
            eprintln!("[notifications] can't write the agent hook script: {e}");
        }

        // Agent hook events arrive in our own folder, where FSEvents works,
        // so they show the moment the hook runs. Notification Center's folder
        // never reports changes to FSEvents, so the database is checked with
        // a once-a-second stat instead (no SQLite unless the files changed).
        let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
        let mut watcher = notify::recommended_watcher(tx).ok();
        if let Some(w) = watcher.as_mut() {
            if let Err(e) = w.watch(&events, RecursiveMode::NonRecursive) {
                eprintln!("[notifications] can't watch {}: {e}", events.display());
            }
        }

        let mut db = DbWatch::default();
        let mut last_print = None;
        let mut last_full_check = Instant::now();
        let mut last_stop: HashMap<String, Instant> = HashMap::new();

        loop {
            let s = settings();
            let print = db_fingerprint();
            // A full re-read every 30 s catches anything the stat missed, and
            // is how Full Disk Access granted later gets noticed.
            let stale = last_full_check.elapsed() >= Duration::from_secs(30);
            if (s.notifications_enabled || !db.primed) && (print != last_print || stale || !db.primed) {
                last_print = print;
                last_full_check = Instant::now();
                for rec in db.poll() {
                    if !s.notifications_enabled || !s.notification_apps.contains(&rec.bundle_id) {
                        continue;
                    }
                    if rec.title.is_empty() && rec.body.is_empty() {
                        continue;
                    }
                    if s.hide_sensitive_notifications && is_sensitive(&rec.title, &rec.subtitle, &rec.body) {
                        continue;
                    }
                    emit(notice_from_record(&app, rec));
                }
            }

            for (agent, event) in take_events(&events) {
                let enabled = match agent {
                    Agent::Claude => s.claude_code_enabled,
                    Agent::Codex => s.codex_enabled,
                };
                if !enabled {
                    continue;
                }
                let Some(notice) = notice_from_hook(&app, agent, &event) else { continue };
                // Stop can fire twice for one turn (e.g. after a hook retry).
                if notice.status == Some("done") {
                    let now = Instant::now();
                    if last_stop.get(&notice.thread).is_some_and(|t| now.duration_since(*t) < Duration::from_secs(3)) {
                        continue;
                    }
                    last_stop.insert(notice.thread.clone(), now);
                }
                emit(notice);
            }

            if rx.recv_timeout(Duration::from_secs(1)).is_ok() {
                // Let the hook's rename land, and swallow the burst.
                thread::sleep(Duration::from_millis(60));
                while rx.try_recv().is_ok() {}
            }
        }
    });
}

/// A made-up notification so the card can be previewed from Settings.
/// `kind` is "app", "claude-code" or "codex".
pub fn sample(app: &AppHandle, kind: &str) -> Notice {
    let agent = match kind {
        "claude-code" => Some(Agent::Claude),
        "codex" => Some(Agent::Codex),
        _ => None,
    };
    if let Some(agent) = agent {
        let icon = match agent {
            Agent::Claude => app_info(app, CLAUDE_DESKTOP_ID).icon,
            Agent::Codex => None,
        };
        return Notice {
            id: store::new_id(),
            kind: agent.kind(),
            bundle_id: String::new(),
            app_name: agent.label().into(),
            app_path: None,
            title: agent.label().into(),
            subtitle: "pocketplanet".into(),
            body: "Done. Notifications now drop down from the notch with each app's icon.".into(),
            thread: format!("{}:preview", agent.kind()),
            status: Some("done"),
            icon_data_url: icon,
            date_ms: now_ms(),
        };
    }
    let id = "com.apple.mobilesms";
    let info = app_info(app, id);
    Notice {
        id: store::new_id(),
        kind: "app",
        bundle_id: id.into(),
        app_name: info.name,
        app_path: info.path,
        title: "PocketPlanet".into(),
        subtitle: String::new(),
        body: "This is how a message looks in the notch. Hover to keep it open.".into(),
        thread: "preview".into(),
        status: None,
        icon_data_url: info.icon,
        date_ms: now_ms(),
    }
}

// ---------------------------------------------------------------------------
// Agent hooks: ~/.claude/settings.json and ~/.codex/hooks.json share a format
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Agent {
    Claude,
    Codex,
}

impl Agent {
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "claude" => Some(Self::Claude),
            "codex" => Some(Self::Codex),
            _ => None,
        }
    }

    fn kind(self) -> &'static str {
        match self {
            Self::Claude => "claude-code",
            Self::Codex => "codex",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
        }
    }

    fn arg(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }

    fn config_path(self) -> PathBuf {
        match self {
            Self::Claude => home().join(".claude/settings.json"),
            Self::Codex => home().join(".codex/hooks.json"),
        }
    }

    /// Finished, and stopped to ask you something.
    fn events(self) -> [&'static str; 2] {
        match self {
            Self::Claude => ["Stop", "Notification"],
            Self::Codex => ["Stop", "PermissionRequest"],
        }
    }

    fn command(self) -> String {
        format!("\"{}\" {}", hook_script_path().display(), self.arg())
    }

    fn read_config(self) -> Result<Value, String> {
        let path = self.config_path();
        let shown = path.display().to_string().replace(&home().display().to_string(), "~");
        match fs::read_to_string(&path) {
            Ok(raw) if raw.trim().is_empty() => Ok(json!({})),
            Ok(raw) => serde_json::from_str(&raw)
                .map_err(|e| format!("{shown} isn't plain JSON, so it was left alone ({e})")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
            Err(e) => Err(e.to_string()),
        }
    }

    fn write_config(self, value: &Value) -> Result<(), String> {
        let path = self.config_path();
        if path.exists() {
            let name = format!("{}.pocketplanet-backup", path.file_name().unwrap().to_string_lossy());
            let backup = path.with_file_name(name);
            if !backup.exists() {
                fs::copy(&path, &backup).map_err(|e| e.to_string())?;
            }
        }
        fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
        let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
        fs::write(&path, text + "\n").map_err(|e| e.to_string())
    }

    pub fn installed(self) -> bool {
        let Ok(config) = self.read_config() else { return false };
        self.events().iter().all(|event| {
            config
                .pointer(&format!("/hooks/{event}"))
                .and_then(Value::as_array)
                .is_some_and(|entries| entries.iter().any(is_our_entry))
        })
    }

    pub fn install(self) -> Result<(), String> {
        write_hook_script().map_err(|e| e.to_string())?;
        let mut config = self.read_config()?;
        let root = config.as_object_mut().ok_or("the hooks file isn't a JSON object")?;
        let hooks = root.entry("hooks").or_insert_with(|| json!({}));
        let hooks = hooks.as_object_mut().ok_or("\"hooks\" isn't an object")?;
        for event in self.events() {
            let entries = hooks.entry(event).or_insert_with(|| json!([]));
            let entries = entries.as_array_mut().ok_or(format!("\"hooks.{event}\" isn't a list"))?;
            if !entries.iter().any(is_our_entry) {
                entries.push(json!({
                    "hooks": [{ "type": "command", "command": self.command(), "timeout": 5 }]
                }));
            }
        }
        self.write_config(&config)
    }

    pub fn uninstall(self) -> Result<(), String> {
        let mut config = self.read_config()?;
        let Some(hooks) = config.get_mut("hooks").and_then(Value::as_object_mut) else { return Ok(()) };
        for event in self.events() {
            if let Some(entries) = hooks.get_mut(event).and_then(Value::as_array_mut) {
                entries.retain(|e| !is_our_entry(e));
                if entries.is_empty() {
                    hooks.remove(event);
                }
            }
        }
        if hooks.is_empty() {
            config.as_object_mut().map(|o| o.remove("hooks"));
        }
        self.write_config(&config)
    }
}

fn hook_script_path() -> PathBuf {
    store::data_dir().join("agent-hook.sh")
}

fn write_hook_script() -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let script = "#!/bin/sh\n\
# PocketPlanet: hands coding-agent hook events to the notch.\n\
# Prints nothing and always exits 0, so it never changes what the agent does.\n\
agent=\"${1:-claude}\"\n\
dir=\"$(dirname \"$0\")/events\"\n\
mkdir -p \"$dir\" 2>/dev/null || exit 0\n\
tmp=\"$(mktemp \"$dir/.event.XXXXXX\")\" || exit 0\n\
cat > \"$tmp\" && mv \"$tmp\" \"$tmp.$agent.json\"\n\
exit 0\n";
    let path = hook_script_path();
    fs::create_dir_all(path.parent().unwrap())?;
    fs::write(&path, script)?;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755))
}

fn is_our_entry(entry: &Value) -> bool {
    let script = hook_script_path().display().to_string();
    entry.get("hooks").and_then(Value::as_array).is_some_and(|hooks| {
        hooks.iter().any(|h| h.get("command").and_then(Value::as_str).is_some_and(|c| c.contains(&script)))
    })
}

#[cfg(test)]
mod tests {
    use super::{is_sensitive, normalize_bundle_id};

    #[test]
    fn browser_helpers_count_as_the_browser() {
        assert_eq!(normalize_bundle_id("com.google.Chrome.framework.AlertNotificationService"), "com.google.chrome");
        assert_eq!(normalize_bundle_id("com.brave.browser.framework.alertnotificationservice"), "com.brave.browser");
        assert_eq!(normalize_bundle_id("net.whatsapp.WhatsApp"), "net.whatsapp.whatsapp");
    }

    #[test]
    fn hides_codes_and_transactions() {
        assert!(is_sensitive("AX-HDFCBK", "", "Rs 500 debited from a/c XX1234"));
        assert!(is_sensitive("Google", "", "G-482913 is your Google verification code."));
        assert!(is_sensitive("Swiggy", "", "Your OTP is 4821. Do not share it with anyone."));
        assert!(is_sensitive("Amazon", "", "Your order #123 has been shipped"));
        assert!(is_sensitive("Bank", "", "₹1,299.00 spent on your card ending 4421"));
        assert!(is_sensitive("57575", "", "Hello"));
        assert!(is_sensitive("Uber", "", "Use code 839201 to sign in"));
    }

    #[test]
    fn keeps_people() {
        assert!(!is_sensitive("Rahul", "", "we shipped the new build, check it out"));
        assert!(!is_sensitive("Priya", "", "Call me when you see this"));
        assert!(!is_sensitive("Standup", "Teams", "Can you review PR 4821 today?"));
        assert!(!is_sensitive("Mom", "", "Dinner at 8?"));
        assert!(!is_sensitive("Claude", "", "Here's the refactor you asked for."));
    }
}
