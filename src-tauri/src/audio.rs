//! CoreAudio: the default output device's volume and mute, which device that
//! is, and whether headphones are plugged into the built-in jack.
//!
//! Listeners are delivered on the main queue, so all of this runs on the main
//! thread and the state below is only ever touched from there.

use std::cell::RefCell;
use std::collections::HashSet;
use std::ffi::c_void;
use std::ptr::{addr_of, null};
use std::rc::Rc;

use block2::RcBlock;
use crate::macos::{ns_to_string, Id};

#[repr(C)]
struct Addr {
    selector: u32,
    scope: u32,
    element: u32,
}

#[link(name = "CoreAudio", kind = "framework")]
extern "C" {
    fn AudioObjectGetPropertyData(
        id: u32,
        addr: *const Addr,
        qualifier_size: u32,
        qualifier: *const c_void,
        size: *mut u32,
        data: *mut c_void,
    ) -> i32;
    fn AudioObjectSetPropertyData(
        id: u32,
        addr: *const Addr,
        qualifier_size: u32,
        qualifier: *const c_void,
        size: u32,
        data: *const c_void,
    ) -> i32;
    fn AudioObjectHasProperty(id: u32, addr: *const Addr) -> u8;
    fn AudioObjectIsPropertySettable(id: u32, addr: *const Addr, settable: *mut u8) -> i32;
    fn AudioObjectAddPropertyListenerBlock(
        id: u32,
        addr: *const Addr,
        queue: *mut c_void,
        block: &block2::Block<dyn Fn(u32, *const c_void)>,
    ) -> i32;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: *const c_void);
}

extern "C" {
    static _dispatch_main_q: u8;
}

const fn fourcc(s: &[u8; 4]) -> u32 {
    ((s[0] as u32) << 24) | ((s[1] as u32) << 16) | ((s[2] as u32) << 8) | s[3] as u32
}

const SYSTEM_OBJECT: u32 = 1;
const SCOPE_GLOBAL: u32 = fourcc(b"glob");
const SCOPE_OUTPUT: u32 = fourcc(b"outp");
const ELEMENT_MAIN: u32 = 0;

const DEFAULT_OUTPUT: u32 = fourcc(b"dOut");
const VIRTUAL_MAIN_VOLUME: u32 = fourcc(b"vmvc");
const VOLUME_SCALAR: u32 = fourcc(b"volm");
const MUTE: u32 = fourcc(b"mute");
const NAME: u32 = fourcc(b"lnam");
const TRANSPORT: u32 = fourcc(b"tran");
const DATA_SOURCE: u32 = fourcc(b"ssrc");

const TRANSPORT_BUILT_IN: u32 = fourcc(b"bltn");
const TRANSPORT_BLUETOOTH: u32 = fourcc(b"blue");
const TRANSPORT_BLUETOOTH_LE: u32 = fourcc(b"blea");
const TRANSPORT_HDMI: u32 = fourcc(b"hdmi");
const TRANSPORT_DISPLAYPORT: u32 = fourcc(b"dprt");
const TRANSPORT_AIRPLAY: u32 = fourcc(b"airp");
const TRANSPORT_THUNDERBOLT: u32 = fourcc(b"thun");
const SOURCE_HEADPHONES: u32 = fourcc(b"hdpn");

fn addr(selector: u32, scope: u32, element: u32) -> Addr {
    Addr { selector, scope, element }
}

fn has(id: u32, a: &Addr) -> bool {
    unsafe { AudioObjectHasProperty(id, a) != 0 }
}

fn settable(id: u32, a: &Addr) -> bool {
    let mut out = 0u8;
    unsafe { AudioObjectIsPropertySettable(id, a, &mut out) == 0 && out != 0 }
}

fn get<T: Copy + Default>(id: u32, a: &Addr) -> Option<T> {
    if !has(id, a) {
        return None;
    }
    let mut value = T::default();
    let mut size = std::mem::size_of::<T>() as u32;
    let status = unsafe {
        AudioObjectGetPropertyData(id, a, 0, null(), &mut size, &mut value as *mut T as *mut c_void)
    };
    (status == 0).then_some(value)
}

fn set<T: Copy>(id: u32, a: &Addr, value: T) -> bool {
    if !has(id, a) || !settable(id, a) {
        return false;
    }
    let size = std::mem::size_of::<T>() as u32;
    unsafe { AudioObjectSetPropertyData(id, a, 0, null(), size, &value as *const T as *const c_void) == 0 }
}

pub fn default_output() -> Option<u32> {
    get::<u32>(SYSTEM_OBJECT, &addr(DEFAULT_OUTPUT, SCOPE_GLOBAL, ELEMENT_MAIN)).filter(|&d| d != 0)
}

/// 0…1. The "virtual main" volume is what the menu-bar slider moves; devices
/// without one fall back to their main or left/right channel volumes.
pub fn volume(dev: u32) -> Option<f32> {
    if let Some(v) = get::<f32>(dev, &addr(VIRTUAL_MAIN_VOLUME, SCOPE_OUTPUT, ELEMENT_MAIN)) {
        return Some(v);
    }
    if let Some(v) = get::<f32>(dev, &addr(VOLUME_SCALAR, SCOPE_OUTPUT, ELEMENT_MAIN)) {
        return Some(v);
    }
    let l = get::<f32>(dev, &addr(VOLUME_SCALAR, SCOPE_OUTPUT, 1));
    let r = get::<f32>(dev, &addr(VOLUME_SCALAR, SCOPE_OUTPUT, 2));
    match (l, r) {
        (Some(l), Some(r)) => Some((l + r) / 2.0),
        (Some(v), None) | (None, Some(v)) => Some(v),
        _ => None,
    }
}

/// False when the device has no volume we can change (HDMI to a TV, say):
/// the key is then left for macOS to deal with.
pub fn can_set_volume(dev: u32) -> bool {
    [
        addr(VIRTUAL_MAIN_VOLUME, SCOPE_OUTPUT, ELEMENT_MAIN),
        addr(VOLUME_SCALAR, SCOPE_OUTPUT, ELEMENT_MAIN),
        addr(VOLUME_SCALAR, SCOPE_OUTPUT, 1),
    ]
    .iter()
    .any(|a| has(dev, a) && settable(dev, a))
}

pub fn set_volume(dev: u32, value: f32) {
    let value = value.clamp(0.0, 1.0);
    if set(dev, &addr(VIRTUAL_MAIN_VOLUME, SCOPE_OUTPUT, ELEMENT_MAIN), value) {
        return;
    }
    if set(dev, &addr(VOLUME_SCALAR, SCOPE_OUTPUT, ELEMENT_MAIN), value) {
        return;
    }
    set(dev, &addr(VOLUME_SCALAR, SCOPE_OUTPUT, 1), value);
    set(dev, &addr(VOLUME_SCALAR, SCOPE_OUTPUT, 2), value);
}

pub fn muted(dev: u32) -> bool {
    get::<u32>(dev, &addr(MUTE, SCOPE_OUTPUT, ELEMENT_MAIN)).unwrap_or(0) != 0
}

pub fn can_mute(dev: u32) -> bool {
    let a = addr(MUTE, SCOPE_OUTPUT, ELEMENT_MAIN);
    has(dev, &a) && settable(dev, &a)
}

pub fn set_muted(dev: u32, value: bool) -> bool {
    set(dev, &addr(MUTE, SCOPE_OUTPUT, ELEMENT_MAIN), value as u32)
}

pub fn device_name(dev: u32) -> String {
    let a = addr(NAME, SCOPE_GLOBAL, ELEMENT_MAIN);
    let Some(cf) = get::<usize>(dev, &a).filter(|&p| p != 0) else { return String::new() };
    let name = ns_to_string(cf as Id).unwrap_or_default();
    unsafe { CFRelease(cf as *const c_void) };
    name
}

fn transport(dev: u32) -> u32 {
    get::<u32>(dev, &addr(TRANSPORT, SCOPE_GLOBAL, ELEMENT_MAIN)).unwrap_or(0)
}

fn data_source(dev: u32) -> Option<u32> {
    get::<u32>(dev, &addr(DATA_SOURCE, SCOPE_OUTPUT, ELEMENT_MAIN))
}

/// What the HUD draws next to the volume bar.
pub fn output_kind(dev: u32) -> &'static str {
    let name = device_name(dev).to_lowercase();
    match transport(dev) {
        TRANSPORT_BLUETOOTH | TRANSPORT_BLUETOOTH_LE if name.contains("airpods") => "airpods",
        TRANSPORT_BLUETOOTH | TRANSPORT_BLUETOOTH_LE => "headphones",
        TRANSPORT_BUILT_IN if is_wired_headphones(dev) => "headphones",
        TRANSPORT_HDMI | TRANSPORT_DISPLAYPORT | TRANSPORT_THUNDERBOLT => "display",
        TRANSPORT_AIRPLAY => "airplay",
        _ => "speaker",
    }
}

fn is_bluetooth(dev: u32) -> bool {
    matches!(transport(dev), TRANSPORT_BLUETOOTH | TRANSPORT_BLUETOOTH_LE)
}

fn is_built_in(dev: u32) -> bool {
    transport(dev) == TRANSPORT_BUILT_IN
}

/// Intel Macs switch the built-in device's data source to headphones;
/// Apple Silicon Macs add a separate "External Headphones" device instead.
fn is_wired_headphones(dev: u32) -> bool {
    is_built_in(dev)
        && (data_source(dev) == Some(SOURCE_HEADPHONES) || device_name(dev).to_lowercase().contains("headphone"))
}

// ---------------------------------------------------------------------------
// Listening
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq)]
pub struct Level {
    pub volume: f32,
    pub muted: bool,
}

pub enum AudioEvent {
    /// The default output's volume or mute changed.
    Level { dev: u32, level: Level },
    /// Headphones went into (true) or out of the built-in jack.
    Wired(bool),
    /// A different device became the default output. Bluetooth devices are
    /// left out: Bluetooth announces those itself.
    Output { name: String, kind: &'static str },
}

struct State {
    device: u32,
    level: Option<Level>,
    /// Wired headphones are what's playing.
    wired: bool,
    listening: HashSet<u32>,
    handler: Rc<dyn Fn(AudioEvent)>,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
}

fn main_queue() -> *mut c_void {
    addr_of!(_dispatch_main_q) as *mut c_void
}

fn listen(id: u32, a: Addr, f: impl Fn() + 'static) {
    let block = RcBlock::new(move |_n: u32, _addrs: *const c_void| f());
    let status = unsafe { AudioObjectAddPropertyListenerBlock(id, &a, main_queue(), &block) };
    if status != 0 {
        return;
    }
    // Listeners live as long as the process.
    std::mem::forget(block);
}

fn read_level(dev: u32) -> Option<Level> {
    Some(Level { volume: volume(dev)?, muted: muted(dev) })
}

fn watch_device(dev: u32) {
    let fresh = STATE.with_borrow_mut(|s| s.as_mut().map(|s| s.listening.insert(dev)).unwrap_or(false));
    if !fresh {
        return;
    }
    for selector in [VIRTUAL_MAIN_VOLUME, VOLUME_SCALAR, MUTE] {
        for element in [ELEMENT_MAIN, 1] {
            let a = addr(selector, SCOPE_OUTPUT, element);
            if has(dev, &a) {
                listen(dev, a, move || level_changed(dev));
            }
        }
    }
    let a = addr(DATA_SOURCE, SCOPE_OUTPUT, ELEMENT_MAIN);
    if has(dev, &a) {
        listen(dev, a, move || source_changed(dev));
    }
}

fn level_changed(dev: u32) {
    let Some(level) = read_level(dev) else { return };
    let handler = STATE.with_borrow_mut(|s| {
        let s = s.as_mut()?;
        if s.device != dev || s.level == Some(level) {
            return None;
        }
        s.level = Some(level);
        Some(s.handler.clone())
    });
    if let Some(h) = handler {
        h(AudioEvent::Level { dev, level });
    }
}

fn source_changed(dev: u32) {
    let wired = is_wired_headphones(dev);
    let change = STATE.with_borrow_mut(|s| {
        let s = s.as_mut()?;
        if s.device != dev || s.wired == wired {
            return None;
        }
        s.wired = wired;
        Some(s.handler.clone())
    });
    if let Some(h) = change {
        h(AudioEvent::Wired(wired));
    }
}

fn output_changed() {
    let Some(dev) = default_output() else { return };
    watch_device(dev);
    let level = read_level(dev);
    let built_in = is_built_in(dev);
    let wired = is_wired_headphones(dev);
    let change = STATE.with_borrow_mut(|s| {
        let s = s.as_mut()?;
        if s.device == dev {
            return None;
        }
        let was_wired = s.wired;
        s.device = dev;
        s.level = level;
        s.wired = wired;
        Some((s.handler.clone(), was_wired))
    });
    let Some((h, was_wired)) = change else { return };
    if wired && !was_wired {
        h(AudioEvent::Wired(true));
    } else if built_in && was_wired && !wired {
        // Back on the speakers. (Switching to Bluetooth isn't an unplug.)
        h(AudioEvent::Wired(false));
    } else if !is_bluetooth(dev) && !built_in {
        h(AudioEvent::Output { name: device_name(dev), kind: output_kind(dev) });
    }
}

/// Must be called on the main thread.
pub fn start(handler: impl Fn(AudioEvent) + 'static) {
    let dev = default_output().unwrap_or(0);
    STATE.with_borrow_mut(|s| {
        *s = Some(State {
            device: dev,
            level: if dev != 0 { read_level(dev) } else { None },
            wired: dev != 0 && is_wired_headphones(dev),
            listening: HashSet::new(),
            handler: Rc::new(handler),
        })
    });
    if dev != 0 {
        watch_device(dev);
    }
    listen(SYSTEM_OBJECT, addr(DEFAULT_OUTPUT, SCOPE_GLOBAL, ELEMENT_MAIN), output_changed);
}

/// Records a level we set ourselves (from the media keys) and reports it,
/// even when nothing changed: pressing volume-up at full volume should still
/// show the bar.
pub fn report_level(dev: u32) {
    let Some(level) = read_level(dev) else { return };
    let handler = STATE.with_borrow_mut(|s| {
        let s = s.as_mut()?;
        if s.device == dev {
            s.level = Some(level);
        }
        Some(s.handler.clone())
    });
    if let Some(h) = handler {
        h(AudioEvent::Level { dev, level });
    }
}
