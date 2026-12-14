//! Wires the system watchers (audio, HUD keys, battery, devices, calendar)
//! to the notch: decides what's worth showing and sends it to the renderer,
//! which picks what goes on screen.
//!
//! Events: `activity:hud` (volume/brightness), `activity:new` (device and
//! power cards; a repeat with the same id updates the card, e.g. once the
//! battery level is known), `calendar:changed`.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::audio::{self, AudioEvent};
use crate::calendar::{self, CalendarEvent};
use crate::devices::{self, DeviceBattery, DeviceEvent};
use crate::power::{self, Battery, PowerEvent};
use crate::{core, hud, on_main, store, NOTCH};

fn settings() -> store::Settings {
    core().store.settings.lock().unwrap().clone()
}

fn emit(app: &AppHandle, event: &str, payload: Value) {
    if core().notch.lock().unwrap().hidden {
        return;
    }
    let _ = app.emit_to(NOTCH, event, payload);
}

fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

fn volume_hud(app: &AppHandle, dev: u32, level: audio::Level) {
    emit(
        app,
        "activity:hud",
        json!({
            "kind": "volume",
            "value": level.volume,
            "muted": level.muted,
            "device": audio::device_name(dev),
            "output": audio::output_kind(dev),
        }),
    );
}

fn brightness_hud(app: &AppHandle, value: f32) {
    emit(
        app,
        "activity:hud",
        json!({ "kind": "brightness", "value": value, "muted": false, "device": null, "output": null }),
    );
}

// ---------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------

/// Name → (connected, when). One device often shows up twice (several HID
/// interfaces, or Bluetooth then its audio route); the card shows once.
static RECENT: Mutex<Option<HashMap<String, (bool, Instant)>>> = Mutex::new(None);

fn seen_recently(name: &str, connected: bool, window: Duration) -> bool {
    let mut guard = RECENT.lock().unwrap();
    let map = guard.get_or_insert_with(HashMap::new);
    let key = name.to_lowercase();
    let dup = map.get(&key).is_some_and(|(c, t)| *c == connected && t.elapsed() < window);
    if !dup {
        map.insert(key, (connected, Instant::now()));
    }
    dup
}

fn connected_within(name: &str, window: Duration) -> bool {
    let guard = RECENT.lock().unwrap();
    guard
        .as_ref()
        .and_then(|m| m.get(&name.to_lowercase()))
        .is_some_and(|(c, t)| *c && t.elapsed() < window)
}

fn device_payload(id: &str, event: &str, name: &str, kind: &str, battery: Option<&DeviceBattery>) -> Value {
    json!({
        "id": id,
        "kind": "device",
        "event": event,
        "name": name,
        "deviceType": kind,
        "battery": battery,
        "atMs": now_ms(),
    })
}

fn on_device(app: &AppHandle, ev: DeviceEvent) {
    if !settings().device_activity || seen_recently(&ev.name, ev.connected, Duration::from_secs(5)) {
        return;
    }
    let id = store::new_id();
    let event = if ev.connected { "connected" } else { "disconnected" };
    emit(app, "activity:new", device_payload(&id, event, &ev.name, ev.kind, None));
    if ev.connected {
        let app = app.clone();
        let (name, kind) = (ev.name.clone(), ev.kind);
        devices::battery_later(&ev, move |battery| {
            emit(&app, "activity:new", device_payload(&id, "connected", &name, kind, Some(&battery)));
        });
    }
}

fn on_audio(app: &AppHandle, ev: AudioEvent) {
    match ev {
        AudioEvent::Level { dev, level } => {
            if hud::active() {
                volume_hud(app, dev, level);
            }
        }
        AudioEvent::Wired(plugged) => {
            if settings().device_activity && !seen_recently("headphones (wired)", plugged, Duration::from_secs(3)) {
                let event = if plugged { "connected" } else { "disconnected" };
                emit(app, "activity:new", device_payload(&store::new_id(), event, "Headphones", "headphones", None));
            }
        }
        AudioEvent::Output { name, kind } => {
            // Bluetooth devices already got their own card.
            if settings().device_activity && !name.is_empty() && !connected_within(&name, Duration::from_secs(10)) {
                emit(app, "activity:new", device_payload(&store::new_id(), "output", &name, kind, None));
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Power
// ---------------------------------------------------------------------------

fn power_payload(event: &str, b: Battery) -> Value {
    json!({
        "id": store::new_id(),
        "kind": "power",
        "event": event,
        "percent": b.percent,
        "charging": b.charging,
        "atMs": now_ms(),
    })
}

fn on_power(app: &AppHandle, ev: PowerEvent, b: Battery) {
    if !settings().power_activity {
        return;
    }
    let name = match ev {
        PowerEvent::Plugged => "plugged",
        PowerEvent::Unplugged => "unplugged",
        PowerEvent::Low => "low",
        PowerEvent::Full => "full",
    };
    emit(app, "activity:new", power_payload(name, b));
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

static EVENTS: Mutex<Vec<CalendarEvent>> = Mutex::new(Vec::new());

pub fn calendar_events() -> Vec<CalendarEvent> {
    EVENTS.lock().unwrap().clone()
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/// Main thread, once at launch.
pub fn start(app: &AppHandle) {
    let a = app.clone();
    audio::start(move |ev| on_audio(&a, ev));

    let a = app.clone();
    power::start(move |ev, b| on_power(&a, ev, b));

    let a = app.clone();
    hud::set_brightness_handler(move |v| brightness_hud(&a, v));

    let a = app.clone();
    calendar::start(
        || settings().calendar_enabled,
        move |events| {
            *EVENTS.lock().unwrap() = events.clone();
            let _ = a.emit_to(NOTCH, "calendar:changed", events);
        },
    );

    apply_settings(app);
}

/// The media keys are only taken while the notch can show the popup.
fn hud_wanted() -> bool {
    settings().hud_enabled && !core().notch.lock().unwrap().hidden
}

/// Brings the watchers in line with the settings. Main thread.
pub fn apply_settings(app: &AppHandle) {
    let s = settings();
    hud::sync(hud_wanted());
    if s.device_activity && !devices::started() {
        // Starting IOBluetooth is what asks for Bluetooth permission, so it
        // waits until the setting is on.
        let a = app.clone();
        devices::start(move |ev| on_device(&a, ev));
    }
    calendar::refresh();
}

/// Called from the settings window's poll and the heartbeat, so permission
/// granted in System Settings takes effect without a restart.
pub fn recheck(app: &AppHandle) {
    on_main(app, |_| hud::sync(hud_wanted()));
}

// ---------------------------------------------------------------------------
// Previews from Settings
// ---------------------------------------------------------------------------

pub fn preview(app: &AppHandle, kind: &str) {
    match kind {
        "volume" => {
            let dev = audio::default_output().unwrap_or(0);
            let level = audio::Level { volume: audio::volume(dev).unwrap_or(0.5), muted: false };
            volume_hud(app, dev, level);
        }
        "brightness" => brightness_hud(app, 0.7),
        "charging" => {
            let b = power::read().unwrap_or(Battery { percent: 64, plugged: true, charging: true, charged: false });
            emit(app, "activity:new", power_payload("plugged", Battery { plugged: true, charging: true, ..b }));
        }
        "low" => emit(
            app,
            "activity:new",
            power_payload("low", Battery { percent: 10, plugged: false, charging: false, charged: false }),
        ),
        "airpods" => {
            let battery = DeviceBattery { left: Some(92), right: Some(88), case: Some(47), main: None };
            emit(app, "activity:new", device_payload(&store::new_id(), "connected", "AirPods Pro", "airpods", Some(&battery)));
        }
        "mouse" => {
            let battery = DeviceBattery { main: Some(64), ..Default::default() };
            emit(app, "activity:new", device_payload(&store::new_id(), "connected", "Magic Mouse", "mouse", Some(&battery)));
        }
        "meeting" => {
            let start = now_ms() + 5.0 * 60_000.0;
            emit(
                app,
                "activity:new",
                json!({
                    "id": store::new_id(),
                    "kind": "meeting",
                    "atMs": now_ms(),
                    "event": {
                        "id": "preview",
                        "title": "Design review",
                        "startMs": start,
                        "endMs": start + 30.0 * 60_000.0,
                        "location": "",
                        "calendar": "Work",
                        "color": "#0a84ff",
                        "meetingUrl": "https://meet.google.com/abc-defg-hij",
                        "meetingService": "Meet"
                    }
                }),
            );
        }
        _ => {}
    }
}
