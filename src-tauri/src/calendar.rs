//! Upcoming events from the Calendar app's accounts (iCloud, Google,
//! Exchange…) through EventKit, with the video-call link pulled out of each.
//!
//! A worker thread re-reads the next day and a half of events whenever
//! EventKit says the store changed, and once a minute regardless, and hands
//! the list over only when it actually changed.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use block2::RcBlock;
use objc2::rc::autoreleasepool;
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2::{class, msg_send, sel};
use regex::Regex;
use serde::Serialize;

use crate::macos::{ns, ns_to_string, Id};

#[link(name = "EventKit", kind = "framework")]
extern "C" {}

const ENTITY_EVENT: usize = 0;
const STATUS_CANCELED: isize = 3;
const PARTICIPANT_DECLINED: isize = 3;
const LOOK_BACK_SECS: f64 = 3.0 * 3600.0;
const LOOK_AHEAD_SECS: f64 = 36.0 * 3600.0;
const MAX_EVENTS: usize = 12;

#[derive(Clone, Serialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    pub start_ms: f64,
    pub end_ms: f64,
    pub location: String,
    pub calendar: String,
    /// "#rrggbb"
    pub color: String,
    pub meeting_url: Option<String>,
    pub meeting_service: Option<&'static str>,
}

fn event_store_class() -> Option<&'static AnyClass> {
    AnyClass::get(c"EKEventStore")
}

/// notDetermined, restricted, denied, granted, writeOnly
pub fn status() -> &'static str {
    let Some(cls) = event_store_class() else { return "restricted" };
    let status: isize = unsafe { msg_send![cls, authorizationStatusForEntityType: ENTITY_EVENT] };
    match status {
        0 => "notDetermined",
        1 => "restricted",
        2 => "denied",
        3 => "granted",
        4 => "writeOnly",
        _ => "denied",
    }
}

/// Shows macOS's calendar prompt (only the first time; after that it's
/// System Settings). `done` runs on an arbitrary thread.
pub fn request_access(done: impl FnOnce(bool) + Send + 'static) {
    let Some(cls) = event_store_class() else {
        done(false);
        return;
    };
    let done = Mutex::new(Some(done));
    let block = RcBlock::new(move |granted: Bool, _error: Id| {
        if let Some(f) = done.lock().unwrap().take() {
            f(granted.as_bool());
        }
    });
    unsafe {
        let store: Id = msg_send![cls, new];
        let full_access = sel!(requestFullAccessToEventsWithCompletion:);
        let responds: bool = msg_send![store, respondsToSelector: full_access];
        if responds {
            let _: () = msg_send![store, requestFullAccessToEventsWithCompletion: &*block];
        } else {
            let _: () = msg_send![store, requestAccessToEntityType: ENTITY_EVENT, completion: &*block];
        }
        // The store has to outlive the prompt; it's tiny and asked for once.
        std::mem::forget(block);
    }
}

// ---------------------------------------------------------------------------
// Meeting links
// ---------------------------------------------------------------------------

fn meeting_patterns() -> &'static [(Regex, &'static str)] {
    static P: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    P.get_or_init(|| {
        let tail = r#"[^\s<>"')\]]+"#;
        [
            (format!(r"https://(?:[\w-]+\.)?zoom\.us/(?:j|my|w|s)/{tail}"), "Zoom"),
            (r"https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}".to_string(), "Meet"),
            (format!(r"https://teams\.microsoft\.com/l/meetup-join/{tail}"), "Teams"),
            (format!(r"https://teams\.live\.com/meet/{tail}"), "Teams"),
            (format!(r"https://[\w-]+\.webex\.com/{tail}"), "Webex"),
            (format!(r"https://app\.slack\.com/huddle/{tail}"), "Slack"),
            (format!(r"https://(?:[\w-]+\.)?whereby\.com/{tail}"), "Whereby"),
            (format!(r"https://facetime\.apple\.com/join{tail}"), "FaceTime"),
            (format!(r"https://(?:app\.)?cal\.com/video/{tail}"), "Cal.com"),
        ]
        .into_iter()
        .map(|(p, name)| (Regex::new(&format!("(?i){p}")).unwrap(), name))
        .collect()
    })
}

/// The first video-call link in the event's URL, location or notes.
pub fn find_meeting(fields: &[&str]) -> Option<(String, &'static str)> {
    for field in fields {
        for (re, service) in meeting_patterns() {
            if let Some(m) = re.find(field) {
                let url = m.as_str().trim_end_matches(['.', ',', ';', '>']).to_string();
                return Some((url, service));
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Reading events
// ---------------------------------------------------------------------------

fn str_prop(obj: Id, getter: &str) -> String {
    if obj.is_null() {
        return String::new();
    }
    let v: Id = unsafe { msg_send![obj, valueForKey: &*ns(getter)] };
    ns_to_string(v).unwrap_or_default()
}

fn date_ms(date: Id) -> f64 {
    if date.is_null() {
        return 0.0;
    }
    let secs: f64 = unsafe { msg_send![date, timeIntervalSince1970] };
    secs * 1000.0
}

fn hex_color(calendar: Id) -> String {
    unsafe {
        if calendar.is_null() {
            return "#8e8e93".into();
        }
        let color: Id = msg_send![calendar, color];
        if color.is_null() {
            return "#8e8e93".into();
        }
        let space: Id = msg_send![class!(NSColorSpace), sRGBColorSpace];
        let rgb: Id = msg_send![color, colorUsingColorSpace: space];
        if rgb.is_null() {
            return "#8e8e93".into();
        }
        let r: f64 = msg_send![rgb, redComponent];
        let g: f64 = msg_send![rgb, greenComponent];
        let b: f64 = msg_send![rgb, blueComponent];
        let c = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
        format!("#{:02x}{:02x}{:02x}", c(r), c(g), c(b))
    }
}

fn declined(event: Id) -> bool {
    unsafe {
        let attendees: Id = msg_send![event, attendees];
        if attendees.is_null() {
            return false;
        }
        let count: usize = msg_send![attendees, count];
        for i in 0..count {
            let p: Id = msg_send![attendees, objectAtIndex: i];
            let me: bool = msg_send![p, isCurrentUser];
            if me {
                let status: isize = msg_send![p, participantStatus];
                return status == PARTICIPANT_DECLINED;
            }
        }
        false
    }
}

fn fetch(store: Id) -> Vec<CalendarEvent> {
    autoreleasepool(|_| unsafe {
        let start: Id = msg_send![class!(NSDate), dateWithTimeIntervalSinceNow: -LOOK_BACK_SECS];
        let end: Id = msg_send![class!(NSDate), dateWithTimeIntervalSinceNow: LOOK_AHEAD_SECS];
        let predicate: Id = msg_send![
            store,
            predicateForEventsWithStartDate: start,
            endDate: end,
            calendars: std::ptr::null_mut::<AnyObject>()
        ];
        let events: Id = msg_send![store, eventsMatchingPredicate: predicate];
        if events.is_null() {
            return Vec::new();
        }
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs_f64() * 1000.0)
            .unwrap_or(0.0);
        let count: usize = msg_send![events, count];
        let mut out = Vec::new();
        for i in 0..count {
            let e: Id = msg_send![events, objectAtIndex: i];
            let all_day: bool = msg_send![e, isAllDay];
            let status: isize = msg_send![e, status];
            if all_day || status == STATUS_CANCELED || declined(e) {
                continue;
            }
            let start_ms = date_ms(msg_send![e, startDate]);
            let end_ms = date_ms(msg_send![e, endDate]);
            if end_ms <= now_ms {
                continue;
            }
            let url: Id = msg_send![e, URL];
            let url = if url.is_null() { String::new() } else { str_prop(url, "absoluteString") };
            let location = str_prop(e, "location");
            let notes = str_prop(e, "notes");
            let meeting = find_meeting(&[&url, &location, &notes]);
            let calendar: Id = msg_send![e, calendar];
            let id = format!("{}@{}", str_prop(e, "eventIdentifier"), start_ms as i64);
            out.push(CalendarEvent {
                id,
                title: str_prop(e, "title"),
                start_ms,
                end_ms,
                location,
                calendar: str_prop(calendar, "title"),
                color: hex_color(calendar),
                meeting_url: meeting.as_ref().map(|m| m.0.clone()),
                meeting_service: meeting.map(|m| m.1),
            });
        }
        out.sort_by(|a, b| a.start_ms.total_cmp(&b.start_ms));
        out.truncate(MAX_EVENTS);
        out
    })
}

// ---------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------

static WAKE: OnceLock<Mutex<Sender<()>>> = OnceLock::new();
static RUNNING: AtomicBool = AtomicBool::new(false);

/// Re-read now (setting toggled, access granted).
pub fn refresh() {
    if let Some(tx) = WAKE.get() {
        let _ = tx.lock().unwrap().send(());
    }
}

/// Main thread (for the change observer). `enabled` is read each round;
/// `emit` gets the list every time it changes.
pub fn start(enabled: impl Fn() -> bool + Send + 'static, emit: impl Fn(Vec<CalendarEvent>) + Send + 'static) {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    let (tx, rx) = mpsc::channel();
    let _ = WAKE.set(Mutex::new(tx));
    observe_changes();
    thread::spawn(move || worker(rx, enabled, emit));
}

fn observe_changes() {
    unsafe {
        let center: Id = msg_send![class!(NSNotificationCenter), defaultCenter];
        let block = RcBlock::new(|_n: Id| refresh());
        let _: Id = msg_send![
            center,
            addObserverForName: &*ns("EKEventStoreChangedNotification"),
            object: std::ptr::null_mut::<AnyObject>(),
            queue: std::ptr::null_mut::<AnyObject>(),
            usingBlock: &*block
        ];
        std::mem::forget(block);
    }
}

struct Store(Id);
unsafe impl Send for Store {}

fn worker(rx: Receiver<()>, enabled: impl Fn() -> bool, emit: impl Fn(Vec<CalendarEvent>)) {
    let mut store: Option<Store> = None;
    let mut last: Option<Vec<CalendarEvent>> = None;
    loop {
        let events = if enabled() && status() == "granted" {
            // Made after access is granted: a store from before keeps
            // returning nothing.
            let s = store.get_or_insert_with(|| {
                let cls = event_store_class().expect("EventKit");
                Store(unsafe { msg_send![cls, new] })
            });
            fetch(s.0)
        } else {
            Vec::new()
        };
        if last.as_ref() != Some(&events) {
            emit(events.clone());
            last = Some(events);
        }
        // Coalesce bursts of change notifications.
        if rx.recv_timeout(Duration::from_secs(60)).is_ok() {
            thread::sleep(Duration::from_millis(300));
            while rx.try_recv().is_ok() {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::find_meeting;

    #[test]
    fn finds_links() {
        let (url, s) = find_meeting(&["", "Join: https://us02web.zoom.us/j/8812345678?pwd=abc."]).unwrap();
        assert_eq!((url.as_str(), s), ("https://us02web.zoom.us/j/8812345678?pwd=abc", "Zoom"));
        let (url, s) = find_meeting(&["Room 4", "Meet: <https://meet.google.com/abc-defg-hij>"]).unwrap();
        assert_eq!((url.as_str(), s), ("https://meet.google.com/abc-defg-hij", "Meet"));
        let (_, s) = find_meeting(&["https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=y"]).unwrap();
        assert_eq!(s, "Teams");
        assert!(find_meeting(&["https://example.com/zoom.us/j/1", "Conference room B"]).is_none());
        assert!(find_meeting(&["http://meet.google.com/abc-defg-hij"]).is_none());
    }
}
