//! The Mac's own battery: plugged in, unplugged, low, and fully charged.
//! IOKit calls us on the main run loop whenever the power source changes.

use std::cell::RefCell;
use std::ffi::c_void;
use std::ptr::null_mut;

use objc2::msg_send;

use crate::macos::{ns, ns_to_string, Id};

#[link(name = "IOKit", kind = "framework")]
extern "C" {
    fn IOPSCopyPowerSourcesInfo() -> *const c_void;
    fn IOPSCopyPowerSourcesList(blob: *const c_void) -> *const c_void;
    fn IOPSGetPowerSourceDescription(blob: *const c_void, ps: *const c_void) -> *const c_void;
    fn IOPSNotificationCreateRunLoopSource(
        callback: unsafe extern "C" fn(*mut c_void),
        context: *mut c_void,
    ) -> *mut c_void;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: *const c_void);
    fn CFRunLoopGetMain() -> *mut c_void;
    fn CFRunLoopAddSource(run_loop: *mut c_void, source: *mut c_void, mode: *const c_void);
    static kCFRunLoopDefaultMode: *const c_void;
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Battery {
    pub percent: i64,
    pub plugged: bool,
    pub charging: bool,
    pub charged: bool,
}

pub enum PowerEvent {
    Plugged,
    Unplugged,
    Low,
    Full,
}

/// Warn when the battery drops through these, while on battery power.
const LOW_LEVELS: [i64; 2] = [20, 10];

fn dict_get(dict: Id, key: &str) -> Id {
    unsafe { msg_send![dict, objectForKey: &*ns(key)] }
}

fn dict_int(dict: Id, key: &str) -> Option<i64> {
    let v = dict_get(dict, key);
    (!v.is_null()).then(|| unsafe { msg_send![v, longLongValue] })
}

fn dict_bool(dict: Id, key: &str) -> bool {
    let v = dict_get(dict, key);
    !v.is_null() && unsafe { msg_send![v, boolValue] }
}

fn dict_str(dict: Id, key: &str) -> Option<String> {
    ns_to_string(dict_get(dict, key))
}

/// None on a Mac without a battery.
pub fn read() -> Option<Battery> {
    unsafe {
        let blob = IOPSCopyPowerSourcesInfo();
        if blob.is_null() {
            return None;
        }
        let list = IOPSCopyPowerSourcesList(blob);
        let mut found = None;
        if !list.is_null() {
            let list_id = list as Id;
            let count: usize = msg_send![list_id, count];
            for i in 0..count {
                let ps: Id = msg_send![list_id, objectAtIndex: i];
                let desc = IOPSGetPowerSourceDescription(blob, ps as *const c_void) as Id;
                if desc.is_null() || dict_str(desc, "Type").as_deref() != Some("InternalBattery") {
                    continue;
                }
                let current = dict_int(desc, "Current Capacity").unwrap_or(0);
                let max = dict_int(desc, "Max Capacity").unwrap_or(100).max(1);
                found = Some(Battery {
                    percent: (current * 100 / max).clamp(0, 100),
                    plugged: dict_str(desc, "Power Source State").as_deref() == Some("AC Power"),
                    charging: dict_bool(desc, "Is Charging"),
                    charged: dict_bool(desc, "Is Charged"),
                });
                break;
            }
            CFRelease(list);
        }
        CFRelease(blob);
        found
    }
}

struct State {
    last: Option<Battery>,
    handler: Box<dyn Fn(PowerEvent, Battery)>,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
}

fn events_between(prev: Battery, now: Battery) -> Vec<PowerEvent> {
    let mut out = Vec::new();
    if now.plugged && !prev.plugged {
        out.push(PowerEvent::Plugged);
    } else if !now.plugged && prev.plugged {
        out.push(PowerEvent::Unplugged);
    }
    if !now.plugged && LOW_LEVELS.iter().any(|&l| prev.percent > l && now.percent <= l) {
        out.push(PowerEvent::Low);
    }
    if now.plugged && prev.plugged && now.charged && !prev.charged {
        out.push(PowerEvent::Full);
    }
    out
}

unsafe extern "C" fn on_change(_ctx: *mut c_void) {
    let Some(now) = read() else { return };
    STATE.with_borrow_mut(|s| {
        let Some(s) = s.as_mut() else { return };
        let prev = s.last.replace(now);
        if let Some(prev) = prev {
            for event in events_between(prev, now) {
                (s.handler)(event, now);
            }
        }
    });
}

/// Main thread only. Does nothing on desktops.
pub fn start(handler: impl Fn(PowerEvent, Battery) + 'static) {
    let Some(initial) = read() else { return };
    STATE.with_borrow_mut(|s| *s = Some(State { last: Some(initial), handler: Box::new(handler) }));
    unsafe {
        let source = IOPSNotificationCreateRunLoopSource(on_change, null_mut());
        if !source.is_null() {
            CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopDefaultMode);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b(percent: i64, plugged: bool) -> Battery {
        Battery { percent, plugged, charging: plugged, charged: false }
    }

    #[test]
    fn plug_and_low() {
        assert!(matches!(events_between(b(50, false), b(50, true))[..], [PowerEvent::Plugged]));
        assert!(matches!(events_between(b(50, true), b(50, false))[..], [PowerEvent::Unplugged]));
        assert!(matches!(events_between(b(21, false), b(20, false))[..], [PowerEvent::Low]));
        assert!(matches!(events_between(b(11, false), b(10, false))[..], [PowerEvent::Low]));
        assert!(events_between(b(20, false), b(19, false)).is_empty());
        assert!(events_between(b(21, true), b(20, true)).is_empty());
    }
}
