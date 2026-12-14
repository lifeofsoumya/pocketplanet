//! Everything that has to talk to AppKit directly. Tauri covers ordinary
//! windows; a notch overlay needs a non-activating panel pinned above the
//! menu bar, plus a handful of system services Electron used to wrap for us.

use std::ffi::CStr;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use base64::Engine;
use block2::RcBlock;
use objc2::rc::autoreleasepool;
use objc2::runtime::{AnyClass, AnyObject, AnyProtocol, Bool, ClassBuilder, Sel};
use objc2::{class, msg_send, sel};
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};

pub type Id = *mut AnyObject;

#[link(name = "AppKit", kind = "framework")]
extern "C" {}
#[link(name = "AVFoundation", kind = "framework")]
extern "C" {}
#[link(name = "ServiceManagement", kind = "framework")]
extern "C" {}

pub fn ns(s: &str) -> objc2::rc::Retained<NSString> {
    NSString::from_str(s)
}

pub fn ns_to_string(s: Id) -> Option<String> {
    if s.is_null() {
        return None;
    }
    unsafe {
        let utf8: *const std::ffi::c_char = msg_send![s, UTF8String];
        if utf8.is_null() {
            return None;
        }
        Some(CStr::from_ptr(utf8).to_string_lossy().into_owned())
    }
}

// ---------------------------------------------------------------------------
// Notch panel
// ---------------------------------------------------------------------------

/// The panel only accepts key status (keyboard input) while the Notes editor
/// is focused, so glancing at or clicking the notch never steals typing focus
/// from the app you're actually in.
static CAN_BECOME_KEY: AtomicBool = AtomicBool::new(false);

unsafe extern "C-unwind" fn can_become_key(_this: &AnyObject, _sel: Sel) -> Bool {
    Bool::new(CAN_BECOME_KEY.load(Ordering::Relaxed))
}

unsafe extern "C-unwind" fn no(_this: &AnyObject, _sel: Sel) -> Bool {
    Bool::NO
}

// AppKit pushes windows out from under the menu bar; the notch lives there.
unsafe extern "C-unwind" fn constrain_frame(
    _this: &AnyObject,
    _sel: Sel,
    frame: NSRect,
    _screen: Id,
) -> NSRect {
    frame
}

fn panel_class() -> &'static AnyClass {
    static CLASS: OnceLock<&'static AnyClass> = OnceLock::new();
    CLASS.get_or_init(|| {
        let mut builder = ClassBuilder::new(c"PPNotchPanel", class!(NSPanel))
            .expect("PPNotchPanel registered twice");
        unsafe {
            builder.add_method(
                sel!(canBecomeKeyWindow),
                can_become_key as unsafe extern "C-unwind" fn(_, _) -> _,
            );
            builder.add_method(
                sel!(canBecomeMainWindow),
                no as unsafe extern "C-unwind" fn(_, _) -> _,
            );
            builder.add_method(
                sel!(constrainFrameRect:toScreen:),
                constrain_frame as unsafe extern "C-unwind" fn(_, _, _, _) -> _,
            );
        }
        builder.register()
    })
}

const NS_WINDOW_STYLE_NONACTIVATING_PANEL: usize = 1 << 7;
// NSMainMenuWindowLevel + 3: above app windows and the menu bar, but below
// the system's drag-and-drop imagery so a file dragged onto the shelf stays
// visible.
const NOTCH_LEVEL: isize = 24 + 3;
// canJoinAllSpaces | stationary | ignoresCycle | fullScreenAuxiliary
const NOTCH_COLLECTION: usize = (1 << 0) | (1 << 4) | (1 << 6) | (1 << 8);

pub const WINDOW_W: f64 = 600.0;
pub const WINDOW_H: f64 = 195.0;

/// Turns tao's NSWindow into a non-activating NSPanel: clicks on it never
/// activate PocketPlanet or pull focus away from the frontmost app.
///
/// Swapping the class in place is only memory-safe when NSPanel adds no
/// instance storage over NSWindow (tao keeps its own state past NSWindow's
/// ivars). That's been true for every macOS release, but it's checked rather
/// than assumed: if it ever changes, the window stays an ordinary
/// (activating) window instead of corrupting memory.
pub fn make_notch_panel(ns_window: Id) {
    unsafe {
        let panel = class!(NSPanel);
        let window = class!(NSWindow);
        if panel.instance_size() == window.instance_size() {
            objc2::ffi::object_setClass(ns_window, panel_class());
            let _: () = msg_send![ns_window, setStyleMask: NS_WINDOW_STYLE_NONACTIVATING_PANEL];
            let _: () = msg_send![ns_window, setFloatingPanel: Bool::YES];
            let _: () = msg_send![ns_window, setBecomesKeyOnlyIfNeeded: Bool::YES];
            let _: () = msg_send![ns_window, setWorksWhenModal: Bool::YES];
        } else {
            eprintln!("[notch] NSPanel layout changed; leaving notch as a plain window");
        }
        // NSPanel defaults this to YES, which would make the notch vanish
        // whenever another app is frontmost — i.e. always.
        let _: () = msg_send![ns_window, setHidesOnDeactivate: Bool::NO];
        let _: () = msg_send![ns_window, setHasShadow: Bool::NO];
        let _: () = msg_send![ns_window, setOpaque: Bool::NO];
        let clear: Id = msg_send![class!(NSColor), clearColor];
        let _: () = msg_send![ns_window, setBackgroundColor: clear];
    }
    reassert_panel(ns_window, true);
}

/// Top-center of the menu-bar screen, in Cocoa (bottom-left origin) points.
fn notch_frame() -> Option<NSRect> {
    unsafe {
        let screens: Id = msg_send![class!(NSScreen), screens];
        let count: usize = msg_send![screens, count];
        if count == 0 {
            return None;
        }
        let main: Id = msg_send![screens, objectAtIndex: 0usize];
        let f: NSRect = msg_send![main, frame];
        Some(NSRect::new(
            NSPoint::new(
                (f.origin.x + f.size.width / 2.0 - WINDOW_W / 2.0).round(),
                f.origin.y + f.size.height - WINDOW_H,
            ),
            NSSize::new(WINDOW_W, WINDOW_H),
        ))
    }
}

/// Height of the menu-bar screen, used to flip Cocoa's bottom-left Y axis.
fn primary_height() -> f64 {
    unsafe {
        let screens: Id = msg_send![class!(NSScreen), screens];
        let count: usize = msg_send![screens, count];
        if count == 0 {
            return 0.0;
        }
        let main: Id = msg_send![screens, objectAtIndex: 0usize];
        let f: NSRect = msg_send![main, frame];
        f.size.height
    }
}

/// Window rect in top-left-origin points: (x, y, w, h).
pub fn notch_rect_top_left() -> (f64, f64, f64, f64) {
    match notch_frame() {
        Some(f) => {
            let top = primary_height() - (f.origin.y + f.size.height);
            (f.origin.x, top, f.size.width, f.size.height)
        }
        None => (0.0, 0.0, 0.0, 0.0),
    }
}

/// macOS silently drops a panel's level / Space membership across sleep,
/// lock, fullscreen Spaces and display changes. Re-applying is idempotent and
/// cheap, so it's done on every transition we hear about.
pub fn reassert_panel(ns_window: Id, visible: bool) {
    unsafe {
        let _: () = msg_send![ns_window, setLevel: NOTCH_LEVEL];
        let _: () = msg_send![ns_window, setCollectionBehavior: NOTCH_COLLECTION];
        if let Some(target) = notch_frame() {
            let current: NSRect = msg_send![ns_window, frame];
            if current != target {
                let _: () = msg_send![ns_window, setFrame: target, display: Bool::YES];
            }
        }
        let is_visible: bool = msg_send![ns_window, isVisible];
        if visible && !is_visible {
            let _: () = msg_send![ns_window, orderFrontRegardless];
        } else if !visible && is_visible {
            let _: () = msg_send![ns_window, orderOut: null_mut::<AnyObject>()];
        }
    }
}

pub fn set_panel_key(ns_window: Id, key: bool) {
    CAN_BECOME_KEY.store(key, Ordering::Relaxed);
    unsafe {
        if key {
            let _: () = msg_send![ns_window, makeKeyWindow];
        } else {
            let is_key: bool = msg_send![ns_window, isKeyWindow];
            if is_key {
                let _: () = msg_send![ns_window, resignKeyWindow];
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Cursor + event-driven hover
// ---------------------------------------------------------------------------

/// Global cursor position in top-left-origin points of the menu-bar screen.
pub fn cursor_top_left() -> (f64, f64) {
    unsafe {
        let p: NSPoint = msg_send![class!(NSEvent), mouseLocation];
        (p.x, primary_height() - p.y)
    }
}

/// Calls `on_move` (on the main thread) whenever the mouse moves anywhere,
/// instead of polling the cursor around the clock. A still mouse costs
/// nothing. Mouse-moved monitoring needs no Accessibility permission.
pub fn install_mouse_monitors(on_move: impl Fn() + 'static) {
    // MouseMoved, LeftMouseDragged, RightMouseDragged, OtherMouseDragged
    let mask: u64 = (1 << 5) | (1 << 6) | (1 << 7) | (1 << 27);
    let on_move = std::rc::Rc::new(on_move);
    unsafe {
        let global_cb = on_move.clone();
        let global = RcBlock::new(move |_event: Id| global_cb());
        let _: Id = msg_send![
            class!(NSEvent),
            addGlobalMonitorForEventsMatchingMask: mask,
            handler: &*global
        ];
        let local = RcBlock::new(move |event: Id| -> Id {
            on_move();
            event
        });
        let _: Id = msg_send![
            class!(NSEvent),
            addLocalMonitorForEventsMatchingMask: mask,
            handler: &*local
        ];
        // Monitors live for the whole process.
        std::mem::forget(global);
        std::mem::forget(local);
    }
}

/// Re-runs `f` on wake, Space switches and display changes — the transitions
/// that knock an overlay panel out of place.
pub fn observe_system_changes(f: impl Fn() + 'static) {
    let f = std::rc::Rc::new(f);
    unsafe {
        let main_queue: Id = msg_send![class!(NSOperationQueue), mainQueue];
        let workspace: Id = msg_send![class!(NSWorkspace), sharedWorkspace];
        let ws_center: Id = msg_send![workspace, notificationCenter];
        let app_center: Id = msg_send![class!(NSNotificationCenter), defaultCenter];
        for (center, name) in [
            (ws_center, "NSWorkspaceDidWakeNotification"),
            (ws_center, "NSWorkspaceActiveSpaceDidChangeNotification"),
            (ws_center, "NSWorkspaceSessionDidBecomeActiveNotification"),
            (app_center, "NSApplicationDidChangeScreenParametersNotification"),
        ] {
            let cb = f.clone();
            let block = RcBlock::new(move |_n: Id| cb());
            let name = ns(name);
            let _: Id = msg_send![
                center,
                addObserverForName: &*name,
                object: null_mut::<AnyObject>(),
                queue: main_queue,
                usingBlock: &*block
            ];
            std::mem::forget(block);
        }
    }
}

// ---------------------------------------------------------------------------
// File icons
// ---------------------------------------------------------------------------

/// The Finder icon for any path (app bundles included) as a PNG data URL,
/// rendered at `points` × 2 pixels. Rendering small keeps each icon a few KB
/// instead of a full-resolution .icns dump.
pub fn icon_data_url(path: &str, points: f64) -> Option<String> {
    autoreleasepool(|_| unsafe {
        let workspace: Id = msg_send![class!(NSWorkspace), sharedWorkspace];
        let image: Id = msg_send![workspace, iconForFile: &*ns(path)];
        if image.is_null() {
            return None;
        }
        let px = (points * 2.0) as isize;
        let rep: Id = msg_send![class!(NSBitmapImageRep), alloc];
        let rep: Id = msg_send![
            rep,
            initWithBitmapDataPlanes: null_mut::<*mut u8>(),
            pixelsWide: px,
            pixelsHigh: px,
            bitsPerSample: 8isize,
            samplesPerPixel: 4isize,
            hasAlpha: Bool::YES,
            isPlanar: Bool::NO,
            colorSpaceName: &*ns("NSDeviceRGBColorSpace"),
            bytesPerRow: 0isize,
            bitsPerPixel: 0isize
        ];
        if rep.is_null() {
            return None;
        }
        let _: () = msg_send![rep, setSize: NSSize::new(points, points)];
        let ctx: Id = msg_send![class!(NSGraphicsContext), graphicsContextWithBitmapImageRep: rep];
        let _: () = msg_send![class!(NSGraphicsContext), saveGraphicsState];
        let _: () = msg_send![class!(NSGraphicsContext), setCurrentContext: ctx];
        let zero = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(0.0, 0.0));
        let _: () = msg_send![
            image,
            drawInRect: NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(points, points)),
            fromRect: zero,
            operation: 2usize, // NSCompositingOperationSourceOver
            fraction: 1.0f64
        ];
        let _: () = msg_send![class!(NSGraphicsContext), restoreGraphicsState];
        let props: Id = msg_send![class!(NSDictionary), dictionary];
        // NSBitmapImageFileTypePNG
        let data: Id = msg_send![rep, representationUsingType: 4usize, properties: props];
        let _: () = msg_send![rep, release];
        if data.is_null() {
            return None;
        }
        let len: usize = msg_send![data, length];
        let bytes: *const u8 = msg_send![data, bytes];
        let slice = std::slice::from_raw_parts(bytes, len);
        Some(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(slice)
        ))
    })
}

/// Where an app with this bundle id is installed. Launch Services matches ids
/// case-insensitively, which matters because Notification Center stores them
/// lowercased.
pub fn app_path_for_bundle_id(bundle_id: &str) -> Option<String> {
    autoreleasepool(|_| unsafe {
        let workspace: Id = msg_send![class!(NSWorkspace), sharedWorkspace];
        let url: Id = msg_send![workspace, URLForApplicationWithBundleIdentifier: &*ns(bundle_id)];
        if url.is_null() {
            return None;
        }
        let path: Id = msg_send![url, path];
        ns_to_string(path)
    })
}

/// The name Finder shows for a path ("Microsoft Teams", not "Microsoft Teams.app").
pub fn display_name(path: &str) -> String {
    let name = autoreleasepool(|_| unsafe {
        let fm: Id = msg_send![class!(NSFileManager), defaultManager];
        let name: Id = msg_send![fm, displayNameAtPath: &*ns(path)];
        ns_to_string(name)
    });
    name.unwrap_or_else(|| path.rsplit('/').next().unwrap_or(path).to_string())
        .trim_end_matches(".app")
        .to_string()
}

// ---------------------------------------------------------------------------
// Dragging a shelf file out to Finder
// ---------------------------------------------------------------------------

unsafe extern "C-unwind" fn source_operation_mask(
    _this: &AnyObject,
    _sel: Sel,
    _session: Id,
    _context: isize,
) -> usize {
    1 // NSDragOperationCopy — never move the user's file out from under them
}

fn drag_source() -> Id {
    struct Source(Id);
    unsafe impl Send for Source {}
    unsafe impl Sync for Source {}
    static SOURCE: OnceLock<Source> = OnceLock::new();
    SOURCE
        .get_or_init(|| unsafe {
            let mut builder = ClassBuilder::new(c"PPDragSource", class!(NSObject))
                .expect("PPDragSource registered twice");
            if let Some(proto) = AnyProtocol::get(c"NSDraggingSource") {
                builder.add_protocol(proto);
            }
            builder.add_method(
                sel!(draggingSession:sourceOperationMaskForDraggingContext:),
                source_operation_mask as unsafe extern "C-unwind" fn(_, _, _, _) -> _,
            );
            let cls = builder.register();
            let obj: Id = msg_send![cls, new];
            Source(obj)
        })
        .0
}

/// Starts a real OS drag session carrying the file, so it can be dropped on
/// Finder, Mail, or any other app.
pub fn start_file_drag(ns_window: Id, path: &str) {
    unsafe {
        let view: Id = msg_send![ns_window, contentView];
        if view.is_null() {
            return;
        }
        let url: Id = msg_send![class!(NSURL), fileURLWithPath: &*ns(path)];
        let item: Id = msg_send![class!(NSDraggingItem), alloc];
        let item: Id = msg_send![item, initWithPasteboardWriter: url];
        let workspace: Id = msg_send![class!(NSWorkspace), sharedWorkspace];
        let icon: Id = msg_send![workspace, iconForFile: &*ns(path)];

        let in_window: NSPoint = msg_send![ns_window, mouseLocationOutsideOfEventStream];
        let in_view: NSPoint =
            msg_send![view, convertPoint: in_window, fromView: null_mut::<AnyObject>()];
        let frame = NSRect::new(
            NSPoint::new(in_view.x - 24.0, in_view.y - 24.0),
            NSSize::new(48.0, 48.0),
        );
        let _: () = msg_send![item, setDraggingFrame: frame, contents: icon];

        let process: Id = msg_send![class!(NSProcessInfo), processInfo];
        let uptime: f64 = msg_send![process, systemUptime];
        let window_number: isize = msg_send![ns_window, windowNumber];
        let event: Id = msg_send![
            class!(NSEvent),
            mouseEventWithType: 6usize, // NSEventTypeLeftMouseDragged
            location: in_window,
            modifierFlags: 0usize,
            timestamp: uptime,
            windowNumber: window_number,
            context: null_mut::<AnyObject>(),
            eventNumber: 0isize,
            clickCount: 1isize,
            pressure: 1.0f32
        ];
        if event.is_null() {
            let _: () = msg_send![item, release];
            return;
        }
        let items: Id = msg_send![class!(NSArray), arrayWithObject: item];
        let _: () = msg_send![item, release];
        let _: Id = msg_send![
            view,
            beginDraggingSessionWithItems: items,
            event: event,
            source: drag_source()
        ];
    }
}

// ---------------------------------------------------------------------------
// App picker (non-modal NSOpenPanel — no nested event loop)
// ---------------------------------------------------------------------------

pub fn pick_application(on_pick: impl Fn(String) + 'static) {
    unsafe {
        let panel: Id = msg_send![class!(NSOpenPanel), openPanel];
        let _: () = msg_send![panel, setCanChooseFiles: Bool::YES];
        let _: () = msg_send![panel, setCanChooseDirectories: Bool::NO];
        let _: () = msg_send![panel, setAllowsMultipleSelection: Bool::NO];
        let apps_url: Id = msg_send![class!(NSURL), fileURLWithPath: &*ns("/Applications")];
        let _: () = msg_send![panel, setDirectoryURL: apps_url];
        let app_ext = ns("app");
        let types: Id = msg_send![class!(NSArray), arrayWithObject: &*app_ext];
        let _: () = msg_send![panel, setAllowedFileTypes: types];

        let app: Id = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![app, activateIgnoringOtherApps: Bool::YES];

        let _: () = msg_send![panel, retain];
        let panel_ptr = panel as usize;
        let handler = RcBlock::new(move |result: isize| {
            let panel = panel_ptr as Id;
            if result == 1 {
                let url: Id = msg_send![panel, URL];
                if !url.is_null() {
                    let path: Id = msg_send![url, path];
                    if let Some(path) = ns_to_string(path) {
                        on_pick(path);
                    }
                }
            }
            let _: () = msg_send![panel, release];
        });
        let _: () = msg_send![panel, beginWithCompletionHandler: &*handler];
    }
}

// ---------------------------------------------------------------------------
// Launch at login (SMAppService, macOS 13+)
// ---------------------------------------------------------------------------

fn main_app_service() -> Option<Id> {
    let cls = AnyClass::get(c"SMAppService")?;
    let svc: Id = unsafe { msg_send![cls, mainAppService] };
    (!svc.is_null()).then_some(svc)
}

pub fn launch_at_login() -> bool {
    main_app_service()
        .map(|svc| {
            let status: isize = unsafe { msg_send![svc, status] };
            status == 1 // SMAppServiceStatusEnabled
        })
        .unwrap_or(false)
}

pub fn set_launch_at_login(enabled: bool) {
    let Some(svc) = main_app_service() else { return };
    unsafe {
        let err: *mut Id = null_mut();
        let ok: bool = if enabled {
            msg_send![svc, registerAndReturnError: err]
        } else {
            msg_send![svc, unregisterAndReturnError: err]
        };
        if !ok {
            eprintln!("[login-item] could not change launch-at-login (only works from the bundled app)");
        }
    }
}

// ---------------------------------------------------------------------------
// Camera permission
// ---------------------------------------------------------------------------

/// False only when the user (or a profile) has explicitly denied the camera.
/// "Not determined" returns true so getUserMedia can raise the system prompt.
pub fn camera_allowed() -> bool {
    let Some(cls) = AnyClass::get(c"AVCaptureDevice") else { return true };
    let status: isize = unsafe { msg_send![cls, authorizationStatusForMediaType: &*ns("vide")] };
    status == 0 || status == 3
}

// ---------------------------------------------------------------------------
// App Nap
// ---------------------------------------------------------------------------

struct Activity(Id);
unsafe impl Send for Activity {}

static ACTIVITY: std::sync::Mutex<Option<Activity>> = std::sync::Mutex::new(None);

/// Opts out of App Nap so the first hover after a long idle stretch isn't
/// sluggish. Unlike Electron's power-save blocker, this does NOT stop the Mac
/// from idle-sleeping.
pub fn set_app_nap_disabled(disabled: bool) {
    let mut slot = ACTIVITY.lock().unwrap();
    unsafe {
        let process: Id = msg_send![class!(NSProcessInfo), processInfo];
        if disabled && slot.is_none() {
            // NSActivityUserInitiatedAllowingIdleSystemSleep
            let options: u64 = 0x00FF_FFFF & !(1u64 << 20);
            let reason = ns("Keep the notch responsive");
            let token: Id =
                msg_send![process, beginActivityWithOptions: options, reason: &*reason];
            let _: () = msg_send![token, retain];
            *slot = Some(Activity(token));
        } else if !disabled {
            if let Some(Activity(token)) = slot.take() {
                let _: () = msg_send![process, endActivity: token];
                let _: () = msg_send![token, release];
            }
        }
    }
}

/// Plays a built-in alert sound. NSSound keeps itself alive while playing.
pub fn play_sound(name: &str) {
    // Names only, never paths: soundNamed: looks in the system sound folders.
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric()) {
        return;
    }
    unsafe {
        let sound: Id = msg_send![class!(NSSound), soundNamed: &*ns(name)];
        if !sound.is_null() {
            let _: () = msg_send![sound, stop];
            let _: Bool = msg_send![sound, play];
        }
    }
}

pub fn is_main_thread() -> bool {
    objc2::MainThreadMarker::new().is_some()
}
