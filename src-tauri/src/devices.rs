//! Devices connecting and disconnecting: classic Bluetooth (AirPods,
//! headphones, Magic Mouse/Keyboard/Trackpad, game controllers) through
//! IOBluetooth, and Bluetooth LE mice and keyboards (most non-Apple ones),
//! which IOBluetooth doesn't report, through IOKit's HID devices.
//!
//! Battery levels come a moment later: Apple's input devices publish theirs
//! in the IOKit registry, AirPods and other headphones only through
//! system_profiler.

use std::cell::RefCell;
use std::collections::HashMap;
use std::ffi::{c_char, c_void};
use std::process::Command;
use std::ptr::null;
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use objc2::runtime::{AnyClass, AnyObject, ClassBuilder, Sel};
use objc2::{msg_send, sel};
use serde::Serialize;
use serde_json::Value;

use crate::macos::{ns, ns_to_string, Id};

#[link(name = "IOBluetooth", kind = "framework")]
extern "C" {}

#[link(name = "IOKit", kind = "framework")]
extern "C" {
    fn IONotificationPortCreate(main_port: u32) -> *mut c_void;
    fn IONotificationPortGetRunLoopSource(port: *mut c_void) -> *mut c_void;
    fn IOServiceMatching(name: *const c_char) -> *mut c_void;
    fn IOServiceAddMatchingNotification(
        port: *mut c_void,
        notification_type: *const c_char,
        matching: *mut c_void,
        callback: unsafe extern "C" fn(*mut c_void, u32),
        refcon: *mut c_void,
        iterator: *mut u32,
    ) -> i32;
    fn IOServiceGetMatchingServices(main_port: u32, matching: *mut c_void, iterator: *mut u32) -> i32;
    fn IOIteratorNext(iterator: u32) -> u32;
    fn IOObjectRelease(object: u32) -> i32;
    fn IORegistryEntryCreateCFProperty(entry: u32, key: *const c_void, alloc: *const c_void, options: u32) -> *const c_void;
    fn IORegistryEntryGetRegistryEntryID(entry: u32, id: *mut u64) -> i32;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: *const c_void);
    fn CFRunLoopGetMain() -> *mut c_void;
    fn CFRunLoopAddSource(run_loop: *mut c_void, source: *mut c_void, mode: *const c_void);
    static kCFRunLoopDefaultMode: *const c_void;
}

#[derive(Clone, Default, Serialize, PartialEq, Debug)]
pub struct DeviceBattery {
    pub main: Option<i64>,
    pub left: Option<i64>,
    pub right: Option<i64>,
    pub case: Option<i64>,
}

impl DeviceBattery {
    fn is_empty(&self) -> bool {
        self.main.is_none() && self.left.is_none() && self.right.is_none() && self.case.is_none()
    }
}

#[derive(Clone, Debug)]
pub struct DeviceEvent {
    pub connected: bool,
    pub name: String,
    /// airpods, headphones, speaker, mouse, keyboard, trackpad, gamepad, phone, other
    pub kind: &'static str,
    /// Bluetooth address, for looking the battery up afterwards.
    pub address: Option<String>,
}

type Handler = Box<dyn Fn(DeviceEvent)>;

thread_local! {
    static HANDLER: RefCell<Option<Handler>> = const { RefCell::new(None) };
    /// BLE HID registry entry id → (name, kind), so a disconnect can be named.
    static HID_DEVICES: RefCell<HashMap<u64, (String, &'static str)>> = RefCell::new(HashMap::new());
}

/// IOBluetooth replays every already-connected device when we register;
/// those aren't news.
static STARTED: OnceLock<Instant> = OnceLock::new();
const STARTUP_QUIET: Duration = Duration::from_secs(4);

fn starting_up() -> bool {
    STARTED.get().is_none_or(|t| t.elapsed() < STARTUP_QUIET)
}

fn announce(event: DeviceEvent) {
    if starting_up() {
        return;
    }
    HANDLER.with_borrow(|h| {
        if let Some(h) = h {
            h(event);
        }
    });
}

/// Name first (it's what the user called it), then the Bluetooth class.
pub fn classify(name: &str, major: u32, minor: u32) -> &'static str {
    let n = name.to_lowercase();
    if n.contains("airpods") {
        return "airpods";
    }
    if n.contains("trackpad") {
        return "trackpad";
    }
    if n.contains("mouse") || n.contains("mx master") || n.contains("mx anywhere") {
        return "mouse";
    }
    if n.contains("keyboard") || n.contains("keys") {
        return "keyboard";
    }
    if n.contains("controller") || n.contains("gamepad") || n.contains("dualsense") || n.contains("dualshock") {
        return "gamepad";
    }
    if n.contains("beats") || n.contains("buds") || n.contains("headphone") || n.contains("wh-1000") {
        return "headphones";
    }
    match major {
        // Audio/video: headset, hands-free, headphones vs. speakers.
        0x04 => match minor {
            0x05 | 0x08 => "speaker",
            _ => "headphones",
        },
        // Peripheral: the minor class's top two bits say keyboard/pointer.
        0x05 => match minor & 0x30 {
            0x10 | 0x30 => "keyboard",
            0x20 => "mouse",
            _ if minor & 0x0F == 0x01 || minor & 0x0F == 0x02 => "gamepad",
            _ => "other",
        },
        0x02 => "phone",
        _ => "other",
    }
}

// ---------------------------------------------------------------------------
// Classic Bluetooth (IOBluetooth)
// ---------------------------------------------------------------------------

fn bt_event(device: Id, connected: bool) -> Option<DeviceEvent> {
    if device.is_null() {
        return None;
    }
    unsafe {
        let name: Id = msg_send![device, name];
        let address: Id = msg_send![device, addressString];
        let major: u32 = msg_send![device, deviceClassMajor];
        let minor: u32 = msg_send![device, deviceClassMinor];
        let name = ns_to_string(name).filter(|n| !n.is_empty()).or_else(|| ns_to_string(address))?;
        Some(DeviceEvent {
            kind: classify(&name, major, minor),
            name,
            connected,
            address: ns_to_string(address),
        })
    }
}

unsafe extern "C-unwind" fn bt_connected(this: &AnyObject, _sel: Sel, _note: Id, device: Id) {
    if device.is_null() {
        return;
    }
    // Ask to hear when this one goes away. The returned registration lives
    // until it fires, which is once.
    let observer = this as *const AnyObject as Id;
    let note: Id = msg_send![
        device,
        registerForDisconnectNotification: observer,
        selector: sel!(disconnected:device:)
    ];
    if !note.is_null() {
        let _: Id = msg_send![note, retain];
    }
    if let Some(event) = bt_event(device, true) {
        announce(event);
    }
}

unsafe extern "C-unwind" fn bt_disconnected(_this: &AnyObject, _sel: Sel, note: Id, device: Id) {
    if let Some(event) = bt_event(device, false) {
        announce(event);
    }
    if !note.is_null() {
        let _: () = msg_send![note, unregister];
        let _: () = msg_send![note, release];
    }
}

fn observer() -> Id {
    struct Observer(Id);
    unsafe impl Send for Observer {}
    unsafe impl Sync for Observer {}
    static OBSERVER: OnceLock<Observer> = OnceLock::new();
    OBSERVER
        .get_or_init(|| unsafe {
            let mut builder = ClassBuilder::new(c"PPBluetoothObserver", objc2::class!(NSObject))
                .expect("PPBluetoothObserver registered twice");
            builder.add_method(
                sel!(connected:device:),
                bt_connected as unsafe extern "C-unwind" fn(_, _, _, _),
            );
            builder.add_method(
                sel!(disconnected:device:),
                bt_disconnected as unsafe extern "C-unwind" fn(_, _, _, _),
            );
            let cls = builder.register();
            let obj: Id = msg_send![cls, new];
            Observer(obj)
        })
        .0
}

fn start_bluetooth() {
    let Some(cls) = AnyClass::get(c"IOBluetoothDevice") else {
        eprintln!("[devices] IOBluetooth isn't available");
        return;
    };
    unsafe {
        let note: Id = msg_send![
            cls,
            registerForConnectNotifications: observer(),
            selector: sel!(connected:device:)
        ];
        if !note.is_null() {
            let _: Id = msg_send![note, retain];
        }
    }
}

// ---------------------------------------------------------------------------
// Bluetooth LE mice and keyboards (IOKit HID)
// ---------------------------------------------------------------------------

fn cf_property(entry: u32, key: &str) -> Id {
    let key = ns(key);
    unsafe { IORegistryEntryCreateCFProperty(entry, &*key as *const _ as *const c_void, null(), 0) as Id }
}

fn property_string(entry: u32, key: &str) -> Option<String> {
    let v = cf_property(entry, key);
    if v.is_null() {
        return None;
    }
    let s = ns_to_string(v);
    unsafe { CFRelease(v as *const c_void) };
    s
}

fn property_int(entry: u32, key: &str) -> Option<i64> {
    let v = cf_property(entry, key);
    if v.is_null() {
        return None;
    }
    let n: i64 = unsafe { msg_send![v, longLongValue] };
    unsafe { CFRelease(v as *const c_void) };
    Some(n)
}

fn entry_id(entry: u32) -> u64 {
    let mut id = 0u64;
    unsafe { IORegistryEntryGetRegistryEntryID(entry, &mut id) };
    id
}

fn hid_kind(entry: u32, name: &str) -> &'static str {
    let page = property_int(entry, "PrimaryUsagePage").unwrap_or(0);
    let usage = property_int(entry, "PrimaryUsage").unwrap_or(0);
    let by_name = classify(name, 0, 0);
    if by_name != "other" {
        return by_name;
    }
    match (page, usage) {
        (1, 1) | (1, 2) => "mouse",
        (1, 6) | (1, 7) => "keyboard",
        (1, 4) | (1, 5) => "gamepad",
        _ => "other",
    }
}

unsafe extern "C" fn hid_matched(_refcon: *mut c_void, iterator: u32) {
    loop {
        let entry = IOIteratorNext(iterator);
        if entry == 0 {
            break;
        }
        if let Some(name) = property_string(entry, "Product").filter(|n| !n.is_empty()) {
            let kind = hid_kind(entry, &name);
            let address = property_string(entry, "DeviceAddress");
            HID_DEVICES.with_borrow_mut(|m| m.insert(entry_id(entry), (name.clone(), kind)));
            announce(DeviceEvent { connected: true, name, kind, address });
        }
        IOObjectRelease(entry);
    }
}

unsafe extern "C" fn hid_terminated(_refcon: *mut c_void, iterator: u32) {
    loop {
        let entry = IOIteratorNext(iterator);
        if entry == 0 {
            break;
        }
        let known = HID_DEVICES.with_borrow_mut(|m| m.remove(&entry_id(entry)));
        if let Some((name, kind)) = known {
            announce(DeviceEvent { connected: false, name, kind, address: None });
        }
        IOObjectRelease(entry);
    }
}

fn ble_matching() -> *mut c_void {
    unsafe {
        let dict = IOServiceMatching(c"IOHIDDevice".as_ptr());
        if !dict.is_null() {
            let _: () = msg_send![
                dict as Id,
                setObject: &*ns("Bluetooth Low Energy"),
                forKey: &*ns("Transport")
            ];
        }
        dict
    }
}

fn start_ble() {
    unsafe {
        let port = IONotificationPortCreate(0);
        if port.is_null() {
            return;
        }
        CFRunLoopAddSource(CFRunLoopGetMain(), IONotificationPortGetRunLoopSource(port), kCFRunLoopDefaultMode);

        // Both iterators must be drained once to arm them. Devices found by
        // that first pass were already connected and are only remembered.
        let mut matched = 0u32;
        if IOServiceAddMatchingNotification(
            port,
            c"IOServiceFirstMatch".as_ptr(),
            ble_matching(),
            hid_matched,
            std::ptr::null_mut(),
            &mut matched,
        ) == 0
        {
            hid_matched(std::ptr::null_mut(), matched);
        }
        let mut terminated = 0u32;
        if IOServiceAddMatchingNotification(
            port,
            c"IOServiceTerminate".as_ptr(),
            ble_matching(),
            hid_terminated,
            std::ptr::null_mut(),
            &mut terminated,
        ) == 0
        {
            hid_terminated(std::ptr::null_mut(), terminated);
        }
    }
}

/// Main thread only; call once. The handler runs on the main thread.
pub fn start(handler: impl Fn(DeviceEvent) + 'static) {
    if STARTED.get().is_some() {
        return;
    }
    HANDLER.with_borrow_mut(|h| *h = Some(Box::new(handler)));
    let _ = STARTED.set(Instant::now());
    start_bluetooth();
    start_ble();
}

pub fn started() -> bool {
    STARTED.get().is_some()
}

// ---------------------------------------------------------------------------
// Battery levels (call off the main thread: system_profiler takes a second)
// ---------------------------------------------------------------------------

fn normalize_address(a: &str) -> String {
    a.to_lowercase().replace(['-', ':'], "")
}

/// Magic Mouse, Keyboard and Trackpad (and some BLE devices) publish their
/// battery level in the IOKit registry.
fn registry_battery(name: &str, address: Option<&str>) -> Option<i64> {
    let address = address.map(normalize_address);
    unsafe {
        let mut iter = 0u32;
        let matching = IOServiceMatching(c"AppleDeviceManagementHIDEventService".as_ptr());
        if IOServiceGetMatchingServices(0, matching, &mut iter) != 0 {
            return None;
        }
        let mut found = None;
        loop {
            let entry = IOIteratorNext(iter);
            if entry == 0 {
                break;
            }
            if found.is_none() {
                let product = property_string(entry, "Product");
                let addr = property_string(entry, "DeviceAddress").map(|a| normalize_address(&a));
                let same = product.as_deref() == Some(name) || (addr.is_some() && addr == address);
                if same {
                    found = property_int(entry, "BatteryPercent");
                }
            }
            IOObjectRelease(entry);
        }
        IOObjectRelease(iter);
        found
    }
}

fn percent(v: Option<&Value>) -> Option<i64> {
    let s = v?.as_str()?;
    s.trim().trim_end_matches('%').trim().parse().ok()
}

/// AirPods and most headphones: left, right and case, as macOS's own
/// Bluetooth report has them.
fn profiler_battery(name: &str, address: Option<&str>) -> Option<DeviceBattery> {
    let out = Command::new("/usr/sbin/system_profiler").args(["SPBluetoothDataType", "-json"]).output().ok()?;
    let json: Value = serde_json::from_slice(&out.stdout).ok()?;
    parse_profiler(&json, name, address)
}

fn parse_profiler(json: &Value, name: &str, address: Option<&str>) -> Option<DeviceBattery> {
    let address = address.map(normalize_address);
    let sections = json.get("SPBluetoothDataType")?.as_array()?;
    for section in sections {
        let Some(connected) = section.get("device_connected").and_then(Value::as_array) else { continue };
        for entry in connected {
            let Some(obj) = entry.as_object() else { continue };
            for (dev_name, info) in obj {
                let addr = info.get("device_address").and_then(Value::as_str).map(normalize_address);
                if dev_name != name && (address.is_none() || addr != address) {
                    continue;
                }
                let battery = DeviceBattery {
                    main: percent(info.get("device_batteryLevelMain")),
                    left: percent(info.get("device_batteryLevelLeft")),
                    right: percent(info.get("device_batteryLevelRight")),
                    case: percent(info.get("device_batteryLevelCase")),
                };
                return (!battery.is_empty()).then_some(battery);
            }
        }
    }
    None
}

static PROFILER_LOCK: Mutex<()> = Mutex::new(());

/// Waits a little for the device to report, then looks its battery up.
pub fn battery_later(event: &DeviceEvent, done: impl FnOnce(DeviceBattery) + Send + 'static) {
    let name = event.name.clone();
    let address = event.address.clone();
    let kind = event.kind;
    thread::spawn(move || {
        for delay in [1500, 2500] {
            thread::sleep(Duration::from_millis(delay));
            if let Some(main) = registry_battery(&name, address.as_deref()) {
                done(DeviceBattery { main: Some(main), ..Default::default() });
                return;
            }
            if matches!(kind, "airpods" | "headphones" | "speaker" | "other") {
                let _guard = PROFILER_LOCK.lock().unwrap();
                if let Some(b) = profiler_battery(&name, address.as_deref()) {
                    done(b);
                    return;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn classifies() {
        assert_eq!(classify("Sam's AirPods Pro", 0x04, 0x01), "airpods");
        assert_eq!(classify("Magic Mouse", 0x05, 0x20), "mouse");
        assert_eq!(classify("Magic Keyboard with Touch ID", 0x05, 0x10), "keyboard");
        assert_eq!(classify("Magic Trackpad", 0x05, 0x20), "trackpad");
        assert_eq!(classify("WH-1000XM5", 0x04, 0x06), "headphones");
        assert_eq!(classify("JBL Flip 6", 0x04, 0x05), "speaker");
        assert_eq!(classify("Xbox Wireless Controller", 0x05, 0x08), "gamepad");
        assert_eq!(classify("Unknown", 0x05, 0x02), "gamepad");
        assert_eq!(classify("Unknown", 0x05, 0x20), "mouse");
    }

    #[test]
    fn reads_airpods_battery() {
        let report = json!({
            "SPBluetoothDataType": [{
                "device_connected": [
                    { "Sam's AirPods Pro": {
                        "device_address": "AA:BB:CC:DD:EE:FF",
                        "device_batteryLevelCase": "45%",
                        "device_batteryLevelLeft": "90 %",
                        "device_batteryLevelRight": "88%"
                    }},
                    { "Magic Mouse": { "device_address": "11:22:33:44:55:66", "device_batteryLevelMain": "60%" } }
                ]
            }]
        });
        let b = parse_profiler(&report, "Sam's AirPods Pro", None).unwrap();
        assert_eq!((b.left, b.right, b.case, b.main), (Some(90), Some(88), Some(45), None));
        let b = parse_profiler(&report, "Renamed", Some("aa-bb-cc-dd-ee-ff")).unwrap();
        assert_eq!(b.left, Some(90));
        assert!(parse_profiler(&report, "Nope", None).is_none());
    }
}
