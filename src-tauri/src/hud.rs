//! Replaces the macOS volume and brightness popups with the notch.
//!
//! The only way to keep Apple's own popup from showing is to catch the media
//! keys before the system does, with an event tap, and change the volume or
//! brightness ourselves. Event taps need Accessibility permission. Without it
//! the tap simply isn't installed and macOS keeps doing its thing.

use std::ffi::{c_char, c_void};
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, AtomicPtr, Ordering};
use std::sync::OnceLock;

use objc2::encode::{Encoding, RefEncode};
use objc2::runtime::Bool;
use objc2::{class, msg_send};

use crate::audio;
use crate::macos::{ns, Id};

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> u8;
    fn AXIsProcessTrustedWithOptions(options: *const c_void) -> u8;
    fn CGEventTapCreate(
        tap: u32,
        place: u32,
        options: u32,
        events_of_interest: u64,
        callback: TapCallback,
        user_info: *mut c_void,
    ) -> *mut c_void;
    fn CGEventTapEnable(tap: *mut c_void, enable: bool);
    fn CGGetActiveDisplayList(max: u32, displays: *mut u32, count: *mut u32) -> i32;
    fn CGDisplayIsBuiltin(display: u32) -> u32;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFMachPortCreateRunLoopSource(alloc: *const c_void, port: *mut c_void, order: isize) -> *mut c_void;
    fn CFRunLoopGetMain() -> *mut c_void;
    fn CFRunLoopAddSource(run_loop: *mut c_void, source: *mut c_void, mode: *const c_void);
    static kCFRunLoopCommonModes: *const c_void;
}

extern "C" {
    fn dlopen(path: *const c_char, mode: i32) -> *mut c_void;
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

/// Opaque CGEventRef, typed so objc2's debug-build signature check accepts
/// it for `+[NSEvent eventWithCGEvent:]`.
#[repr(C)]
struct CGEvent {
    _private: [u8; 0],
}
unsafe impl RefEncode for CGEvent {
    const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__CGEvent", &[]));
}

type TapCallback =
    unsafe extern "C" fn(proxy: *mut c_void, ty: u32, event: *mut c_void, user: *mut c_void) -> *mut c_void;

const SESSION_TAP: u32 = 1;
const HEAD_INSERT: u32 = 0;
const TAP_DEFAULT: u32 = 0;
const NX_SYSDEFINED: u32 = 14;
const TAP_DISABLED_BY_TIMEOUT: u32 = 0xFFFF_FFFE;
const TAP_DISABLED_BY_USER_INPUT: u32 = 0xFFFF_FFFF;
const AUX_CONTROL_BUTTONS: i16 = 8;

const KEY_SOUND_UP: isize = 0;
const KEY_SOUND_DOWN: isize = 1;
const KEY_BRIGHTNESS_UP: isize = 2;
const KEY_BRIGHTNESS_DOWN: isize = 3;
const KEY_MUTE: isize = 7;

const FLAG_SHIFT: usize = 1 << 17;
const FLAG_OPTION: usize = 1 << 19;

/// macOS moves volume and brightness in sixteenths, quarter steps with
/// Shift-Option held.
const STEP: f32 = 1.0 / 16.0;
const FINE_STEP: f32 = 1.0 / 64.0;

static TAP: AtomicPtr<c_void> = AtomicPtr::new(null_mut());
static ENABLED: AtomicBool = AtomicBool::new(false);
static ON_BRIGHTNESS: OnceLock<Box<dyn Fn(f32) + Send + Sync>> = OnceLock::new();

pub fn accessibility_granted() -> bool {
    unsafe { AXIsProcessTrusted() != 0 }
}

/// Adds PocketPlanet to the Accessibility list and shows macOS's prompt
/// pointing the user at it.
pub fn request_accessibility() {
    unsafe {
        let key = ns("AXTrustedCheckOptionPrompt");
        let yes: Id = msg_send![class!(NSNumber), numberWithBool: Bool::YES];
        let dict: Id = msg_send![class!(NSDictionary), dictionaryWithObject: yes, forKey: &*key];
        AXIsProcessTrustedWithOptions(dict as *const c_void);
    }
}

/// True while our popup really replaces Apple's.
pub fn active() -> bool {
    ENABLED.load(Ordering::SeqCst) && !TAP.load(Ordering::SeqCst).is_null() && accessibility_granted()
}

pub fn set_brightness_handler(f: impl Fn(f32) + Send + Sync + 'static) {
    let _ = ON_BRIGHTNESS.set(Box::new(f));
}

/// Installs, enables or disables the tap to match the setting. Cheap, and
/// safe to call often: permission granted after launch is picked up by the
/// next call. Main thread only.
pub fn sync(enabled: bool) {
    ENABLED.store(enabled, Ordering::SeqCst);
    let tap = TAP.load(Ordering::SeqCst);
    if !tap.is_null() {
        unsafe { CGEventTapEnable(tap, enabled) };
        return;
    }
    if !enabled || !accessibility_granted() {
        return;
    }
    unsafe {
        let tap = CGEventTapCreate(SESSION_TAP, HEAD_INSERT, TAP_DEFAULT, 1u64 << NX_SYSDEFINED, on_event, null_mut());
        if tap.is_null() {
            eprintln!("[hud] couldn't create the media-key tap");
            return;
        }
        let source = CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0);
        CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes);
        CGEventTapEnable(tap, true);
        TAP.store(tap, Ordering::SeqCst);
    }
}

unsafe extern "C" fn on_event(_proxy: *mut c_void, ty: u32, event: *mut c_void, _user: *mut c_void) -> *mut c_void {
    if ty == TAP_DISABLED_BY_TIMEOUT || ty == TAP_DISABLED_BY_USER_INPUT {
        let tap = TAP.load(Ordering::SeqCst);
        if !tap.is_null() && ENABLED.load(Ordering::SeqCst) {
            CGEventTapEnable(tap, true);
        }
        return event;
    }
    if ty != NX_SYSDEFINED || !ENABLED.load(Ordering::SeqCst) {
        return event;
    }
    let ns_event: Id = msg_send![class!(NSEvent), eventWithCGEvent: event as *mut CGEvent];
    if ns_event.is_null() {
        return event;
    }
    let subtype: i16 = msg_send![ns_event, subtype];
    if subtype != AUX_CONTROL_BUTTONS {
        return event;
    }
    let data1: isize = msg_send![ns_event, data1];
    let flags: usize = msg_send![ns_event, modifierFlags];
    let key = (data1 & 0xFFFF_0000) >> 16;
    let down = ((data1 & 0xFF00) >> 8) == 0xA;

    // Option alone opens Sound or Displays settings: leave that to macOS.
    let option = flags & FLAG_OPTION != 0;
    let shift = flags & FLAG_SHIFT != 0;
    if option && !shift {
        return event;
    }
    let step = if option && shift { FINE_STEP } else { STEP };

    let handled = match key {
        KEY_SOUND_UP | KEY_SOUND_DOWN | KEY_MUTE => handle_volume(key, down, step),
        KEY_BRIGHTNESS_UP | KEY_BRIGHTNESS_DOWN => handle_brightness(key == KEY_BRIGHTNESS_UP, down, step),
        _ => false,
    };
    if handled {
        null_mut()
    } else {
        event
    }
}

fn snap(value: f32, step: f32) -> f32 {
    ((value / step).round() * step).clamp(0.0, 1.0)
}

/// Returns whether the key was ours to swallow (key-up included).
fn handle_volume(key: isize, down: bool, step: f32) -> bool {
    let Some(dev) = audio::default_output() else { return false };
    let supported = if key == KEY_MUTE { audio::can_mute(dev) } else { audio::can_set_volume(dev) };
    if !supported {
        return false;
    }
    if !down {
        return true;
    }
    let muted = audio::muted(dev);
    match key {
        KEY_MUTE => {
            audio::set_muted(dev, !muted);
        }
        _ => {
            let up = key == KEY_SOUND_UP;
            let current = audio::volume(dev).unwrap_or(0.0);
            let next = snap(current + if up { step } else { -step }, step);
            if up && muted {
                audio::set_muted(dev, false);
            }
            audio::set_volume(dev, next);
            if !up && next <= 0.0 && !muted {
                audio::set_muted(dev, true);
            }
        }
    }
    audio::report_level(dev);
    true
}

// ---------------------------------------------------------------------------
// Built-in display brightness (DisplayServices, a private framework)
// ---------------------------------------------------------------------------

type GetBrightness = unsafe extern "C" fn(u32, *mut f32) -> i32;
type SetBrightness = unsafe extern "C" fn(u32, f32) -> i32;

struct DisplayServices {
    get: GetBrightness,
    set: SetBrightness,
}

fn display_services() -> Option<&'static DisplayServices> {
    static DS: OnceLock<Option<DisplayServices>> = OnceLock::new();
    DS.get_or_init(|| unsafe {
        let handle = dlopen(
            c"/System/Library/PrivateFrameworks/DisplayServices.framework/DisplayServices".as_ptr(),
            1, // RTLD_LAZY
        );
        if handle.is_null() {
            return None;
        }
        let get = dlsym(handle, c"DisplayServicesGetBrightness".as_ptr());
        let set = dlsym(handle, c"DisplayServicesSetBrightness".as_ptr());
        if get.is_null() || set.is_null() {
            return None;
        }
        Some(DisplayServices {
            get: std::mem::transmute::<*mut c_void, GetBrightness>(get),
            set: std::mem::transmute::<*mut c_void, SetBrightness>(set),
        })
    })
    .as_ref()
}

/// The laptop's own screen, if it's on (not in clamshell mode).
fn built_in_display() -> Option<u32> {
    let mut displays = [0u32; 16];
    let mut count = 0u32;
    unsafe {
        if CGGetActiveDisplayList(16, displays.as_mut_ptr(), &mut count) != 0 {
            return None;
        }
    }
    displays[..count as usize].iter().copied().find(|&d| unsafe { CGDisplayIsBuiltin(d) != 0 })
}

fn handle_brightness(up: bool, down: bool, step: f32) -> bool {
    let (Some(ds), Some(display)) = (display_services(), built_in_display()) else { return false };
    let mut current = 0f32;
    if unsafe { (ds.get)(display, &mut current) } != 0 {
        return false;
    }
    if !down {
        return true;
    }
    let next = snap(current + if up { step } else { -step }, step);
    if unsafe { (ds.set)(display, next) } != 0 {
        return false;
    }
    if let Some(f) = ON_BRIGHTNESS.get() {
        f(next);
    }
    true
}
