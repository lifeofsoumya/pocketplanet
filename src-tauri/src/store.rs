//! Settings, notes, pinned apps and the shelf. Files live in the same
//! directory and format the Electron build used, so upgrading keeps them.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::macos;

pub const SLOT_COUNT: i64 = 4;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub show_shelf_tab: bool,
    pub show_notes_tab: bool,
    pub show_mirror_tab: bool,
    pub show_timer_tab: bool,
    pub show_app_shortcuts: bool,
    pub smooth_open: bool,
    /// Mirror other apps' notifications into the notch.
    pub notifications_enabled: bool,
    /// Lowercased bundle ids whose notifications are mirrored.
    pub notification_apps: Vec<String>,
    /// Drop one-time codes and bank/order/delivery messages.
    pub hide_sensitive_notifications: bool,
    /// Show Claude Code hook events (finished, needs input).
    pub claude_code_enabled: bool,
    /// Same for Codex CLI.
    pub codex_enabled: bool,
    /// Volume and brightness popups in the notch instead of macOS's own.
    pub hud_enabled: bool,
    /// Plugged in, unplugged, low battery.
    pub power_activity: bool,
    /// Bluetooth devices and headphones connecting.
    pub device_activity: bool,
    /// Calendar tab and the next meeting in the closed notch.
    pub calendar_enabled: bool,
    /// A card with a Join button a few minutes before each meeting.
    pub meeting_reminders: bool,
}

pub const DEFAULT_NOTIFICATION_APPS: &[&str] = &[
    "com.anthropic.claudefordesktop",
    "com.apple.mobilesms",
    "com.apple.mobilephone",
    "com.apple.facetime",
    "com.microsoft.teams2",
    "net.whatsapp.whatsapp",
    "com.tinyspeck.slackmacgap",
    "ru.keepcoder.telegram",
    "com.hnc.discord",
    "com.apple.ical",
    "com.apple.reminders",
    "com.apple.findmy",
    "com.googlecode.iterm2",
    // Website notifications (Gmail, Calendar, LinkedIn…), see normalize_bundle_id.
    "com.google.chrome",
    "com.brave.browser",
];

impl Default for Settings {
    fn default() -> Self {
        Self {
            show_shelf_tab: true,
            show_notes_tab: true,
            show_mirror_tab: true,
            show_timer_tab: true,
            show_app_shortcuts: false,
            smooth_open: true,
            notifications_enabled: true,
            notification_apps: DEFAULT_NOTIFICATION_APPS.iter().map(|s| s.to_string()).collect(),
            hide_sensitive_notifications: true,
            claude_code_enabled: true,
            codex_enabled: true,
            hud_enabled: false,
            power_activity: true,
            device_activity: true,
            calendar_enabled: false,
            meeting_reminders: true,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShelfItem {
    pub id: String,
    pub path: String,
    pub name: String,
    pub is_directory: bool,
    pub icon_data_url: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PinnedApp {
    pub id: String,
    pub slot: i64,
    pub path: String,
    pub name: String,
    pub icon_data_url: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct StoredApp {
    id: String,
    slot: i64,
    path: String,
}

pub struct Store {
    dir: PathBuf,
    pub settings: Mutex<Settings>,
    pub shelf: Mutex<Vec<ShelfItem>>,
    pub apps: Mutex<Vec<PinnedApp>>,
}

/// `~/Library/Application Support/PocketPlanet` (or `pocketplanet-dev` for
/// debug builds, so experiments never touch real notes).
pub fn data_dir() -> PathBuf {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    let name = if cfg!(debug_assertions) { "pocketplanet-dev" } else { "PocketPlanet" };
    home.join("Library/Application Support").join(name)
}

pub fn new_id() -> String {
    let mut bytes = [0u8; 16];
    if let Ok(mut f) = fs::File::open("/dev/urandom") {
        let _ = f.read_exact(&mut bytes);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let h: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

fn file_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string())
}

fn pinned_app(id: String, slot: i64, path: String) -> PinnedApp {
    PinnedApp {
        icon_data_url: macos::icon_data_url(&path, 64.0),
        name: file_name(&path).trim_end_matches(".app").to_string(),
        id,
        slot,
        path,
    }
}

impl Store {
    pub fn load() -> Self {
        let dir = data_dir();
        let settings = fs::read_to_string(dir.join("settings.json"))
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        Self {
            dir,
            settings: Mutex::new(settings),
            shelf: Mutex::new(Vec::new()),
            apps: Mutex::new(Vec::new()),
        }
    }

    fn write(&self, name: &str, contents: &str) {
        let _ = fs::create_dir_all(&self.dir);
        if let Err(e) = fs::write(self.dir.join(name), contents) {
            eprintln!("[store] could not write {name}: {e}");
        }
    }

    // -- settings ----------------------------------------------------------

    pub fn update_settings(&self, patch: serde_json::Value) -> Settings {
        let mut settings = self.settings.lock().unwrap();
        let mut merged = serde_json::to_value(&*settings).unwrap_or_default();
        if let (Some(target), Some(patch)) = (merged.as_object_mut(), patch.as_object()) {
            for (k, v) in patch {
                target.insert(k.clone(), v.clone());
            }
        }
        *settings = serde_json::from_value(merged).unwrap_or_default();
        self.write("settings.json", &serde_json::to_string(&*settings).unwrap_or_default());
        settings.clone()
    }

    // -- notes -------------------------------------------------------------

    pub fn note(&self) -> String {
        fs::read_to_string(self.dir.join("note.html")).unwrap_or_default()
    }

    pub fn set_note(&self, html: &str) {
        self.write("note.html", html);
    }

    // -- pinned apps -------------------------------------------------------

    pub fn load_apps(&self) {
        let stored: Vec<StoredApp> = fs::read_to_string(self.dir.join("pinned-apps.json"))
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        *self.apps.lock().unwrap() =
            stored.into_iter().map(|s| pinned_app(s.id, s.slot, s.path)).collect();
    }

    fn persist_apps(&self, apps: &[PinnedApp]) {
        let stored: Vec<StoredApp> = apps
            .iter()
            .map(|a| StoredApp { id: a.id.clone(), slot: a.slot, path: a.path.clone() })
            .collect();
        self.write("pinned-apps.json", &serde_json::to_string(&stored).unwrap_or_default());
    }

    pub fn add_app(&self, path: String, slot: i64) -> bool {
        if !path.ends_with(".app") || !(0..SLOT_COUNT).contains(&slot) {
            return false;
        }
        let item = pinned_app(new_id(), slot, path);
        let mut apps = self.apps.lock().unwrap();
        apps.retain(|a| a.slot != slot);
        apps.push(item);
        self.persist_apps(&apps);
        true
    }

    pub fn remove_app(&self, id: &str) {
        let mut apps = self.apps.lock().unwrap();
        apps.retain(|a| a.id != id);
        self.persist_apps(&apps);
    }

    pub fn reorder_apps(&self, from: i64, to: i64) -> bool {
        if from == to {
            return false;
        }
        let mut apps = self.apps.lock().unwrap();
        let Some(from_idx) = apps.iter().position(|a| a.slot == from) else { return false };
        if let Some(to_idx) = apps.iter().position(|a| a.slot == to) {
            apps[to_idx].slot = from;
        }
        apps[from_idx].slot = to;
        self.persist_apps(&apps);
        true
    }

    // -- shelf (in-memory, like before) ------------------------------------

    pub fn add_shelf_paths(&self, paths: Vec<String>) -> Vec<ShelfItem> {
        let mut shelf = self.shelf.lock().unwrap();
        let mut added = Vec::new();
        for path in paths {
            if shelf.iter().any(|i| i.path == path) {
                continue;
            }
            let Ok(meta) = fs::metadata(&path) else { continue };
            let item = ShelfItem {
                id: new_id(),
                name: file_name(&path),
                is_directory: meta.is_dir(),
                icon_data_url: macos::icon_data_url(&path, 32.0),
                path,
            };
            shelf.push(item.clone());
            added.push(item);
        }
        added
    }

    pub fn remove_shelf(&self, id: &str) -> bool {
        let mut shelf = self.shelf.lock().unwrap();
        let before = shelf.len();
        shelf.retain(|i| i.id != id);
        shelf.len() != before
    }
}
