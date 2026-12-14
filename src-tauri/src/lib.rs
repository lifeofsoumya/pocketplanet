mod activity;
mod audio;
mod calendar;
mod devices;
mod hud;
mod macos;
mod media;
mod notifications;
mod power;
mod store;

use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use serde_json::json;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::webview::{PageLoadEvent, WebviewWindowBuilder};
use tauri::{
    ActivationPolicy, AppHandle, Emitter, Manager, RunEvent, TitleBarStyle, WebviewUrl,
};
use tauri_plugin_global_shortcut::{
    Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState,
};

use media::{Media, PlaybackState};
use store::{PinnedApp, Settings, ShelfItem, Store};

// Must match src/shared/layout.ts.
const IDLE_SIZE: (f64, f64) = (188.0, 32.0);
const LIVE_SIZE: (f64, f64) = (250.0, 32.0);
const OPEN_SIZE: (f64, f64) = (540.0, 136.0);
/// How far past the open panel's edges the cursor can stray before it counts
/// as leaving (~3 mm on a MacBook display).
const OPEN_HOVER_MARGIN: f64 = 16.0;

const NOTCH: &str = "notch";
const CLOSE_GRACE_MS: u64 = 260;
const POLL_MS: u64 = 50;

#[derive(Default)]
struct Notch {
    is_open: bool,
    pinned: bool,
    hidden: bool,
    ignoring: bool,
    hovering: bool,
    /// Bumped to cancel a pending auto-close.
    close_gen: u64,
    /// Size of the notification card while one hangs from the closed notch.
    peek: Option<(f64, f64)>,
    /// The current hover is over that card, not the notch itself: the card
    /// becomes clickable but the full panel stays shut.
    peek_hover: bool,
    /// What the closed notch is drawing right now (music, HUD, battery…),
    /// as reported by the renderer, so hovering its wings opens the panel.
    closed_size: Option<(f64, f64)>,
    /// Size of the open panel (the Mirror tab is taller), as reported by the
    /// renderer, so leaving it closes the panel.
    open_size: Option<(f64, f64)>,
}

struct Core {
    notch: Mutex<Notch>,
    store: Store,
    media: Media,
}

static CORE: OnceLock<Core> = OnceLock::new();
static POLL_WANTED: AtomicBool = AtomicBool::new(false);
static POLLING: AtomicBool = AtomicBool::new(false);
/// Cached window rect (top-left origin points), refreshed on reassert.
/// A Timer-tab countdown is running: App Nap stays off so it fires on time.
static TIMER_RUNNING: AtomicBool = AtomicBool::new(false);
static GEOMETRY: Mutex<(f64, f64, f64, f64)> = Mutex::new((0.0, 0.0, 0.0, 0.0));

fn core() -> &'static Core {
    CORE.get().expect("core not initialised")
}

/// All notch state changes happen on the main thread, so AppKit calls are
/// always legal and there are no lock-ordering games with tao's main-thread
/// dispatch.
fn on_main(app: &AppHandle, f: impl FnOnce(&AppHandle) + Send + 'static) {
    if macos::is_main_thread() {
        f(app);
    } else {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || f(&handle));
    }
}

fn ns_window(app: &AppHandle) -> Option<macos::Id> {
    let window = app.get_webview_window(NOTCH)?;
    window.ns_window().ok().map(|p| p as macos::Id)
}

// ---------------------------------------------------------------------------
// Notch state machine (mirrors the Electron main process)
// ---------------------------------------------------------------------------

fn set_ignore(app: &AppHandle, ignore: bool) {
    core().notch.lock().unwrap().ignoring = ignore;
    if let Some(window) = app.get_webview_window(NOTCH) {
        let _ = window.set_ignore_cursor_events(ignore);
    }
    update_poll(app);
}

fn clear_auto_close() {
    core().notch.lock().unwrap().close_gen += 1;
}

fn open_notch(app: &AppHandle) {
    {
        let mut n = core().notch.lock().unwrap();
        if n.hidden {
            return;
        }
        n.close_gen += 1;
        if n.is_open {
            return;
        }
        n.is_open = true;
    }
    let _ = app.emit_to(NOTCH, "notch:force-open", json!({}));
    update_poll(app);
}

fn close_notch(app: &AppHandle) {
    {
        let mut n = core().notch.lock().unwrap();
        n.close_gen += 1;
        n.pinned = false;
        if !n.is_open {
            return;
        }
        n.is_open = false;
    }
    let _ = app.emit_to(NOTCH, "notch:force-close", ());
    update_poll(app);
}

fn toggle_notch(app: &AppHandle) {
    let (hidden, open) = {
        let n = core().notch.lock().unwrap();
        (n.hidden, n.is_open)
    };
    if hidden {
        return;
    }
    set_ignore(app, open);
    if open {
        close_notch(app);
    } else {
        open_notch(app);
    }
}

/// Close after a short grace period, unless something cancels it first.
/// The window stays clickable until it has actually closed, so a click in
/// those few hundred ms can't fall through to the app behind the notch.
fn schedule_close(app: &AppHandle, also_ignore: bool) {
    let gen = {
        let mut n = core().notch.lock().unwrap();
        n.close_gen += 1;
        n.close_gen
    };
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(CLOSE_GRACE_MS));
        on_main(&app, move |app| {
            if core().notch.lock().unwrap().close_gen != gen {
                return;
            }
            close_notch(app);
            if also_ignore {
                set_ignore(app, true);
            }
        });
    });
}

fn apply_hidden(app: &AppHandle, hidden: bool) {
    core().notch.lock().unwrap().hidden = hidden;
    activity::recheck(app);
    if hidden {
        close_notch(app);
    }
    reassert(app);
    set_ignore(app, true);
}

fn reassert(app: &AppHandle) {
    on_main(app, |app| {
        let Some(ns) = ns_window(app) else { return };
        let hidden = core().notch.lock().unwrap().hidden;
        macos::reassert_panel(ns, !hidden);
        *GEOMETRY.lock().unwrap() = macos::notch_rect_top_left();
    });
}

fn on_enter(app: &AppHandle) {
    if core().notch.lock().unwrap().hidden {
        return;
    }
    clear_auto_close();
    set_ignore(app, false);
    open_notch(app);
}

fn on_leave(app: &AppHandle) {
    let (hidden, pinned, open) = {
        let n = core().notch.lock().unwrap();
        (n.hidden, n.pinned, n.is_open)
    };
    if hidden || pinned {
        // Pinned (Shelf): stay interactive so a file dragged in from Finder
        // can still be dropped when it comes back.
        return;
    }
    if open {
        schedule_close(app, true);
    } else {
        set_ignore(app, true);
    }
}

// ---------------------------------------------------------------------------
// Hover: event-driven, with a short-lived poll only while the notch is live
// ---------------------------------------------------------------------------

fn hover_tick(app: &AppHandle) {
    let (cx, cy) = macos::cursor_top_left();
    let (wx, wy, ww, _) = *GEOMETRY.lock().unwrap();
    let live = core().media.is_live();

    let transition = {
        let mut n = core().notch.lock().unwrap();
        let inside = if n.is_open {
            // The open panel plus a small margin, so the cursor can slip just
            // past its edge without closing it.
            let (ow, oh) = n.open_size.unwrap_or(OPEN_SIZE);
            let hx = wx + (ww - ow) / 2.0 - OPEN_HOVER_MARGIN;
            cx >= hx && cx <= hx + ow + 2.0 * OPEN_HOVER_MARGIN && cy >= wy && cy <= wy + oh + OPEN_HOVER_MARGIN
        } else {
            let (sw, sh) = n.peek.or(n.closed_size).unwrap_or(if live { LIVE_SIZE } else { IDLE_SIZE });
            let hx = wx + (ww - sw) / 2.0;
            cx >= hx && cx <= hx + sw && cy >= wy && cy <= wy + sh
        };
        if inside && !n.hovering {
            n.hovering = true;
            Some(true)
        } else if !inside && n.hovering {
            n.hovering = false;
            Some(false)
        } else {
            None
        }
    };

    match transition {
        Some(true) => {
            let peeking = {
                let mut n = core().notch.lock().unwrap();
                n.peek_hover = !n.is_open && n.peek.is_some();
                n.peek_hover
            };
            if peeking {
                set_ignore(app, false);
                let _ = app.emit_to(NOTCH, "notch:peek-hover", true);
            } else {
                on_enter(app);
            }
        }
        Some(false) => {
            let was_peek = std::mem::take(&mut core().notch.lock().unwrap().peek_hover);
            if was_peek {
                set_ignore(app, true);
                let _ = app.emit_to(NOTCH, "notch:peek-hover", false);
            } else {
                on_leave(app);
            }
        }
        None => {}
    }
    update_poll(app);
}

/// While the notch is open, hovered or clickable, the cursor may be over our
/// own window where global monitors can't see it, so a light 20 Hz poll
/// covers that window of time. Everywhere else the mouse monitors are enough
/// and the app sits at zero wakeups.
fn update_poll(app: &AppHandle) {
    let wanted = {
        let n = core().notch.lock().unwrap();
        n.hovering || n.is_open || !n.ignoring
    };
    POLL_WANTED.store(wanted, Ordering::SeqCst);
    if !wanted || POLLING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(POLL_MS));
        if !POLL_WANTED.load(Ordering::SeqCst) {
            POLLING.store(false, Ordering::SeqCst);
            // Re-check: main may have asked again between the load and store.
            if POLL_WANTED.load(Ordering::SeqCst) && !POLLING.swap(true, Ordering::SeqCst) {
                continue;
            }
            return;
        }
        on_main(&app, hover_tick);
    });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn spawn_detached(program: &str, args: Vec<String>) {
    let program = program.to_string();
    thread::spawn(move || {
        if let Err(e) = Command::new(&program).args(&args).status() {
            eprintln!("[{program}] {e}");
        }
    });
}

fn emit_apps(app: &AppHandle) {
    let apps = core().store.apps.lock().unwrap().clone();
    let _ = app.emit_to(NOTCH, "apps:changed", apps);
}

fn emit_shelf(app: &AppHandle) {
    let shelf = core().store.shelf.lock().unwrap().clone();
    let _ = app.emit_to(NOTCH, "shelf:changed", shelf);
}

fn adapter_paths(app: &AppHandle) -> (PathBuf, PathBuf) {
    // Bundled: script in Resources, framework in Contents/Frameworks (copied
    // there with its symlinks intact so codesign accepts it).
    if let Ok(resources) = app.path().resource_dir() {
        let script = resources.join("mediaremote-adapter/mediaremote-adapter.pl");
        let framework = resources.join("../Frameworks/MediaRemoteAdapter.framework");
        if script.exists() && framework.exists() {
            return (script, framework);
        }
    }
    // Dev: the adapter sits next to the repo.
    let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../mediaremote-adapter");
    (
        base.join("mediaremote-adapter.pl"),
        base.join("MediaRemoteAdapter.framework"),
    )
}

// ---------------------------------------------------------------------------
// Commands (sync commands run on the main thread)
// ---------------------------------------------------------------------------

#[tauri::command]
fn media_get_state() -> PlaybackState {
    core().media.state()
}

#[tauri::command]
fn media_command(cmd: String) {
    let id = match cmd.as_str() {
        "play" => 0,
        "pause" => 1,
        "toggle" => 2,
        "next" => 4,
        "previous" => 5,
        _ => return,
    };
    core().media.run(vec!["send".into(), id.to_string()]);
}

#[tauri::command]
fn media_seek(seconds: f64) {
    let micros = (seconds * 1_000_000.0).round() as i64;
    core().media.run(vec!["seek".into(), micros.to_string()]);
}

#[tauri::command]
fn media_set_shuffle(mode: i64) {
    core().media.run(vec!["shuffle".into(), mode.to_string()]);
}

#[tauri::command]
fn media_set_repeat(mode: i64) {
    core().media.run(vec!["repeat".into(), mode.to_string()]);
}

#[tauri::command]
fn shelf_get_all() -> Vec<ShelfItem> {
    core().store.shelf.lock().unwrap().clone()
}

#[tauri::command]
fn shelf_add(app: AppHandle, paths: Vec<String>) -> Vec<ShelfItem> {
    let added = core().store.add_shelf_paths(paths);
    if !added.is_empty() {
        emit_shelf(&app);
    }
    added
}

#[tauri::command]
fn shelf_remove(app: AppHandle, id: String) {
    if core().store.remove_shelf(&id) {
        emit_shelf(&app);
    }
}

#[tauri::command]
fn shelf_open(path: String) {
    spawn_detached("/usr/bin/open", vec![path]);
}

#[tauri::command]
fn shelf_start_drag(app: AppHandle, path: String) {
    on_main(&app, move |app| {
        if let Some(ns) = ns_window(app) {
            macos::start_file_drag(ns, &path);
        }
    });
}

#[tauri::command]
fn apps_get_all() -> Vec<PinnedApp> {
    core().store.apps.lock().unwrap().clone()
}

#[tauri::command]
fn apps_add(app: AppHandle, path: String, slot: i64) {
    if core().store.add_app(path, slot) {
        emit_apps(&app);
    }
}

#[tauri::command]
fn apps_remove(app: AppHandle, id: String) {
    core().store.remove_app(&id);
    emit_apps(&app);
}

#[tauri::command]
fn apps_reorder(app: AppHandle, from_slot: i64, to_slot: i64) {
    if core().store.reorder_apps(from_slot, to_slot) {
        emit_apps(&app);
    }
}

#[tauri::command]
fn apps_pick(app: AppHandle, slot: i64) {
    on_main(&app, move |app| {
        let app = app.clone();
        macos::pick_application(move |path| {
            if core().store.add_app(path, slot) {
                emit_apps(&app);
            }
        });
    });
}

#[tauri::command]
fn apps_launch(path: String) {
    spawn_detached("/usr/bin/open", vec!["-a".into(), path]);
}

#[tauri::command]
fn notes_get() -> String {
    core().store.note()
}

#[tauri::command]
fn notes_set(html: String) {
    core().store.set_note(&html);
}

#[tauri::command]
fn settings_get() -> Settings {
    core().store.settings.lock().unwrap().clone()
}

#[tauri::command]
fn settings_set(app: AppHandle, patch: serde_json::Value) -> Settings {
    let settings = core().store.update_settings(patch);
    macos::set_app_nap_disabled(settings.smooth_open || TIMER_RUNNING.load(Ordering::Relaxed));
    activity::apply_settings(&app);
    let _ = app.emit("settings:changed", settings.clone());
    settings
}

#[tauri::command]
async fn settings_open_window(app: AppHandle) {
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let built = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App("index.html".into()))
        .title("Settings")
        .inner_size(380.0, 640.0)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .center()
        .title_bar_style(TitleBarStyle::Overlay)
        .hidden_title(true)
        .background_color(tauri::window::Color(28, 28, 30, 255))
        .build();
    match built {
        Ok(window) => {
            let _ = window.set_focus();
        }
        Err(e) => eprintln!("[settings] {e}"),
    }
}

#[tauri::command]
fn camera_request_access() -> bool {
    macos::camera_allowed()
}

#[tauri::command]
fn camera_open_settings() {
    spawn_detached(
        "/usr/bin/open",
        vec!["x-apple.systempreferences:com.apple.preference.security?Privacy_Camera".into()],
    );
}

/// Shelf pins the panel open so you can go fetch a file from Finder.
#[tauri::command]
fn notch_set_pinned(app: AppHandle, value: bool) {
    let (was_pinned, hovering, open) = {
        let mut n = core().notch.lock().unwrap();
        let was = n.pinned;
        n.pinned = value;
        (was, n.hovering, n.is_open)
    };
    if value {
        clear_auto_close();
        set_ignore(&app, false);
    } else if was_pinned && !hovering {
        set_ignore(&app, true);
        if open {
            schedule_close(&app, false);
        }
    }
}

#[tauri::command]
fn notch_collapse(app: AppHandle) {
    set_ignore(&app, true);
    close_notch(&app);
}

/// The renderer reports the notification card's size while one is showing,
/// so hover hit-testing matches what's drawn.
#[tauri::command]
fn notch_set_peek(app: AppHandle, width: Option<f64>, height: Option<f64>) {
    let peek = width.zip(height);
    let was_peek_hover = {
        let mut n = core().notch.lock().unwrap();
        n.peek = peek;
        if peek.is_none() && n.peek_hover {
            // The card went away under the cursor. Forget the hover so the
            // next tick re-checks against the plain notch.
            n.peek_hover = false;
            n.hovering = false;
            true
        } else {
            false
        }
    };
    if was_peek_hover {
        set_ignore(&app, true);
        let _ = app.emit_to(NOTCH, "notch:peek-hover", false);
    }
}

#[tauri::command]
fn notch_set_closed_size(width: Option<f64>, height: Option<f64>) {
    core().notch.lock().unwrap().closed_size = width.zip(height);
}

#[tauri::command]
fn notch_set_open_size(width: f64, height: f64) {
    core().notch.lock().unwrap().open_size = Some((width, height));
}

#[tauri::command]
fn notifications_status() -> notifications::NotificationStatus {
    notifications::status()
}

#[tauri::command]
fn notifications_known_apps() -> Vec<notifications::KnownApp> {
    let settings = core().store.settings.lock().unwrap().clone();
    notifications::known_apps(&settings)
}

#[tauri::command]
fn notifications_open_access_settings() {
    spawn_detached(
        "/usr/bin/open",
        vec!["x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles".into()],
    );
}

#[tauri::command]
fn notifications_open_app(path: Option<String>, bundle_id: Option<String>) {
    if let Some(path) = path.filter(|p| !p.is_empty()) {
        spawn_detached("/usr/bin/open", vec!["-a".into(), path]);
    } else if let Some(id) = bundle_id.filter(|b| !b.is_empty()) {
        spawn_detached("/usr/bin/open", vec!["-b".into(), id]);
    }
}

#[tauri::command]
fn notifications_preview(app: AppHandle, kind: String) {
    let notice = notifications::sample(&app, &kind);
    let _ = app.emit_to(NOTCH, "notifications:new", notice);
}

#[tauri::command]
fn agent_hooks_set(agent: String, installed: bool) -> Result<notifications::NotificationStatus, String> {
    let agent = notifications::Agent::from_name(&agent).ok_or("unknown agent")?;
    if installed {
        agent.install()?;
    } else {
        agent.uninstall()?;
    }
    Ok(notifications::status())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SystemStatus {
    accessibility: bool,
    hud_active: bool,
    has_battery: bool,
    /// notDetermined, restricted, denied, granted, writeOnly
    calendar: &'static str,
}

/// Polled by the settings window; also where Accessibility granted in System
/// Settings gets picked up.
#[tauri::command]
fn system_status(app: AppHandle) -> SystemStatus {
    activity::recheck(&app);
    SystemStatus {
        accessibility: hud::accessibility_granted(),
        hud_active: hud::active(),
        has_battery: power::read().is_some(),
        calendar: calendar::status(),
    }
}

#[tauri::command]
fn accessibility_request() {
    hud::request_accessibility();
    spawn_detached(
        "/usr/bin/open",
        vec!["x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility".into()],
    );
}

#[tauri::command]
fn calendar_request_access() {
    calendar::request_access(|_granted| calendar::refresh());
}

#[tauri::command]
fn calendar_open_settings() {
    spawn_detached(
        "/usr/bin/open",
        vec!["x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars".into()],
    );
}

#[tauri::command]
fn calendar_get() -> Vec<calendar::CalendarEvent> {
    activity::calendar_events()
}

#[tauri::command]
fn calendar_open_app() {
    spawn_detached("/usr/bin/open", vec!["-b".into(), "com.apple.iCal".into()]);
}

/// Meeting links come from calendar invites, i.e. other people: only plain
/// https links are opened.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let ok = url.starts_with("https://") && !url.chars().any(|c| c.is_whitespace() || c.is_control());
    if !ok {
        return Err("only https links can be opened".into());
    }
    spawn_detached("/usr/bin/open", vec![url]);
    Ok(())
}

#[tauri::command]
fn activity_preview(app: AppHandle, kind: String) {
    activity::preview(&app, &kind);
}

#[tauri::command]
fn timer_set_running(running: bool) {
    TIMER_RUNNING.store(running, Ordering::Relaxed);
    let smooth_open = core().store.settings.lock().unwrap().smooth_open;
    macos::set_app_nap_disabled(smooth_open || running);
}

/// One of the sounds in /System/Library/Sounds, by name ("Glass").
#[tauri::command]
fn play_system_sound(name: String) {
    macos::play_sound(&name);
}

#[tauri::command]
fn notch_set_editing_focus(app: AppHandle, focused: bool) {
    if let Some(ns) = ns_window(&app) {
        macos::set_panel_key(ns, focused);
    }
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(app, "toggle", "Toggle Notch", true, Some("Ctrl+Alt+N"))?;
    let hide = CheckMenuItem::with_id(app, "hide", "Hide Notch", true, false, None::<&str>)?;
    let login = CheckMenuItem::with_id(
        app,
        "login",
        "Launch at Login",
        true,
        macos::launch_at_login(),
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit PocketPlanet", true, Some("Cmd+Q"))?;
    let menu = Menu::with_items(
        app,
        &[
            &toggle,
            &PredefinedMenuItem::separator(app)?,
            &hide,
            &login,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    let icon = Image::from_bytes(include_bytes!("../../resources/tray/iconTemplate@2x.png"))?;
    TrayIconBuilder::with_id("main")
        .icon_templated(icon)
        .tooltip("PocketPlanet")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "toggle" => toggle_notch(app),
            "hide" => apply_hidden(app, hide.is_checked().unwrap_or(false)),
            "login" => {
                macos::set_launch_at_login(login.is_checked().unwrap_or(false));
                let _ = login.set_checked(macos::launch_at_login());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

fn create_notch_window(app: &AppHandle) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(app, NOTCH, WebviewUrl::App("index.html".into()))
        .title("PocketPlanet")
        .inner_size(macos::WINDOW_W, macos::WINDOW_H)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .accept_first_mouse(true)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        // A reload (dev server restart, crash recovery) drops the renderer
        // back to "closed"; the state machine has to follow it down.
        .on_page_load(|window, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            let app = window.app_handle().clone();
            on_main(&app, |app| {
                let (hidden, hovering) = {
                    let mut n = core().notch.lock().unwrap();
                    n.close_gen += 1;
                    n.is_open = false;
                    n.pinned = false;
                    (n.hidden, n.hovering)
                };
                set_ignore(app, true);
                if !hidden && hovering {
                    set_ignore(app, false);
                    open_notch(app);
                }
            });
        })
        .build()?;

    let ns = window.ns_window()? as macos::Id;
    macos::make_notch_panel(ns);
    *GEOMETRY.lock().unwrap() = macos::notch_rect_top_left();
    let _ = window.set_ignore_cursor_events(true);
    Ok(())
}

pub fn run() {
    let toggle_shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyN);

    let app = tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed && shortcut == &toggle_shortcut {
                        let app = app.clone();
                        on_main(&app.clone(), move |_| toggle_notch(&app));
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            media_get_state,
            media_command,
            media_seek,
            media_set_shuffle,
            media_set_repeat,
            shelf_get_all,
            shelf_add,
            shelf_remove,
            shelf_open,
            shelf_start_drag,
            apps_get_all,
            apps_add,
            apps_remove,
            apps_reorder,
            apps_pick,
            apps_launch,
            notes_get,
            notes_set,
            settings_get,
            settings_set,
            settings_open_window,
            camera_request_access,
            camera_open_settings,
            notch_set_pinned,
            notch_collapse,
            notch_set_editing_focus,
            notch_set_peek,
            notch_set_closed_size,
            notch_set_open_size,
            system_status,
            accessibility_request,
            calendar_request_access,
            calendar_open_settings,
            calendar_get,
            calendar_open_app,
            open_url,
            activity_preview,
            timer_set_running,
            play_system_sound,
            notifications_status,
            notifications_known_apps,
            notifications_open_access_settings,
            notifications_open_app,
            notifications_preview,
            agent_hooks_set,
        ])
        .setup(move |app| {
            app.set_activation_policy(ActivationPolicy::Accessory);
            let handle = app.handle().clone();

            let (script, framework) = adapter_paths(&handle);
            let store = Store::load();
            store.load_apps();
            let smooth_open = store.settings.lock().unwrap().smooth_open;
            let _ = CORE.set(Core {
                notch: Mutex::new(Notch { ignoring: true, ..Default::default() }),
                store,
                media: Media::new(script, framework),
            });
            macos::set_app_nap_disabled(smooth_open);

            create_notch_window(&handle)?;
            build_tray(&handle)?;

            if app.global_shortcut().register(toggle_shortcut).is_err() {
                eprintln!("[shortcut] Control+Option+N is already taken by another app");
            }

            let emitter = handle.clone();
            core().media.start(move |state| {
                let _ = emitter.emit_to(NOTCH, "media:state-changed", state);
            });

            let notice_app = handle.clone();
            notifications::start(
                handle.clone(),
                || core().store.settings.lock().unwrap().clone(),
                move |notice| {
                    if core().notch.lock().unwrap().hidden {
                        return;
                    }
                    let _ = notice_app.emit_to(NOTCH, "notifications:new", notice);
                },
            );

            activity::start(&handle);

            let hover_app = handle.clone();
            macos::install_mouse_monitors(move || hover_tick(&hover_app));

            let reassert_app = handle.clone();
            macos::observe_system_changes(move || reassert(&reassert_app));

            // Heartbeat for the transitions macOS never announces. One
            // wakeup every 15 s is negligible.
            let heartbeat_app = handle.clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_secs(15));
                reassert(&heartbeat_app);
                activity::recheck(&heartbeat_app);
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building PocketPlanet");

    app.run(|app, event| match event {
        // Opening the app again (Finder, Spotlight) when the panel seems lost
        // puts everything back.
        RunEvent::Reopen { .. } => {
            reassert(app);
            if !core().notch.lock().unwrap().hidden {
                set_ignore(app, false);
                open_notch(app);
            }
        }
        // Closing the settings window must not quit a menu-bar app.
        RunEvent::ExitRequested { api, code, .. } if code.is_none() => api.prevent_exit(),
        RunEvent::Exit => {
            if let Some(core) = CORE.get() {
                core.media.stop();
            }
        }
        _ => {}
    });
}
