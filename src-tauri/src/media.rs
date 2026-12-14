//! Now Playing, via mediaremote-adapter.pl + MediaRemoteAdapter.framework.
//! macOS 15.4+ only lets entitled binaries read the private MediaRemote
//! framework, and /usr/bin/perl is one of them — so this stays a Perl helper
//! no matter what language the app itself is written in.

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub bundle_identifier: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: f64,
    pub elapsed_time: f64,
    pub timestamp: f64,
    pub playing: bool,
    pub playback_rate: f64,
    pub shuffle_mode: Option<i64>,
    pub repeat_mode: Option<i64>,
    pub artwork_data_url: Option<String>,
}

#[derive(Deserialize)]
struct Line {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    payload: Payload,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Payload {
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    duration: Option<f64>,
    elapsed_time: Option<f64>,
    shuffle_mode: Option<i64>,
    repeat_mode: Option<i64>,
    artwork_data: Option<String>,
    artwork_mime_type: Option<String>,
    content_item_identifier: Option<String>,
    timestamp: Option<String>,
    playback_rate: Option<f64>,
    playing: Option<bool>,
    parent_application_bundle_identifier: Option<String>,
    bundle_identifier: Option<String>,
}

pub struct Media {
    state: Mutex<PlaybackState>,
    last_content_id: Mutex<Option<String>>,
    child: Mutex<Option<Child>>,
    stopping: AtomicBool,
    script: PathBuf,
    framework: PathBuf,
}

impl Media {
    pub fn new(script: PathBuf, framework: PathBuf) -> Self {
        Self {
            state: Mutex::new(PlaybackState::default()),
            last_content_id: Mutex::new(None),
            child: Mutex::new(None),
            stopping: AtomicBool::new(false),
            script,
            framework,
        }
    }

    pub fn state(&self) -> PlaybackState {
        self.state.lock().unwrap().clone()
    }

    pub fn is_live(&self) -> bool {
        let s = self.state.lock().unwrap();
        !s.title.is_empty() && s.playing
    }

    /// Streams snapshots on a background thread, restarting the helper if it
    /// dies. `on_change` gets every merged state.
    pub fn start(&'static self, on_change: impl Fn(PlaybackState) + Send + 'static) {
        thread::spawn(move || loop {
            if self.stopping.load(Ordering::Relaxed) {
                return;
            }
            // --no-diff: in diff mode a track change arrives without title or
            // artwork and never gets a follow-up, so the old song would stick.
            let spawned = Command::new("/usr/bin/perl")
                .arg(&self.script)
                .arg(&self.framework)
                .args(["stream", "--no-diff", "--debounce=100"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::inherit())
                .spawn();
            match spawned {
                Ok(mut child) => {
                    let stdout = child.stdout.take();
                    *self.child.lock().unwrap() = Some(child);
                    if let Some(stdout) = stdout {
                        for line in BufReader::new(stdout).lines() {
                            let Ok(line) = line else { break };
                            if let Some(state) = self.handle_line(&line) {
                                on_change(state);
                            }
                        }
                    }
                    if let Some(mut child) = self.child.lock().unwrap().take() {
                        let _ = child.wait();
                    }
                    if !self.stopping.load(Ordering::Relaxed) {
                        eprintln!("[mediaremote-adapter] stream exited; restarting");
                    }
                }
                Err(e) => eprintln!("[mediaremote-adapter] spawn failed: {e}"),
            }
            thread::sleep(Duration::from_secs(2));
        });
    }

    pub fn stop(&self) {
        self.stopping.store(true, Ordering::Relaxed);
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// Fire-and-forget control command; reaped on a short-lived thread.
    pub fn run(&self, args: Vec<String>) {
        let script = self.script.clone();
        let framework = self.framework.clone();
        thread::spawn(move || {
            let status = Command::new("/usr/bin/perl")
                .arg(script)
                .arg(framework)
                .args(&args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .status();
            if let Err(e) = status {
                eprintln!("[mediaremote-adapter] {e}");
            }
        });
    }

    fn handle_line(&self, line: &str) -> Option<PlaybackState> {
        let line = line.trim();
        if line.is_empty() {
            return None;
        }
        let parsed: Line = serde_json::from_str(line).ok()?;
        if parsed.kind != "data" {
            return None;
        }
        let p = parsed.payload;
        let mut state = self.state.lock().unwrap();
        let prev = state.clone();

        // The adapter intermittently sends "complete" snapshots with fields
        // missing while a track is still playing, so every field keeps its
        // cached value unless the new message actually carries one.
        let mut next = PlaybackState {
            bundle_identifier: p
                .parent_application_bundle_identifier
                .or(p.bundle_identifier)
                .unwrap_or(prev.bundle_identifier),
            title: p.title.unwrap_or(prev.title.clone()),
            artist: p.artist.unwrap_or(prev.artist),
            album: p.album.unwrap_or(prev.album),
            duration: p.duration.unwrap_or(prev.duration),
            elapsed_time: p.elapsed_time.unwrap_or(prev.elapsed_time),
            timestamp: p
                .timestamp
                .as_deref()
                .and_then(parse_utc_millis)
                .unwrap_or(prev.timestamp),
            playing: p.playing.unwrap_or(prev.playing),
            playback_rate: p.playback_rate.unwrap_or(prev.playback_rate),
            shuffle_mode: p.shuffle_mode.or(prev.shuffle_mode),
            repeat_mode: p.repeat_mode.or(prev.repeat_mode),
            artwork_data_url: match p.artwork_data {
                Some(data) => Some(format!(
                    "data:{};base64,{}",
                    p.artwork_mime_type.as_deref().unwrap_or("image/jpeg"),
                    data.trim()
                )),
                None => prev.artwork_data_url,
            },
        };

        // A track change counts as playing unless the source explicitly says
        // paused — new-track updates often omit `playing`, which would
        // otherwise inherit a stale false and freeze the visualizer.
        let mut last = self.last_content_id.lock().unwrap();
        let content_changed = match (&p.content_item_identifier, last.as_ref()) {
            (Some(new), Some(old)) => new != old,
            _ => false,
        };
        if let Some(id) = p.content_item_identifier {
            *last = Some(id);
        }
        let track_changed = !next.title.is_empty() && (next.title != prev.title || content_changed);
        if track_changed && p.playing.is_none() {
            next.playing = true;
        }

        *state = next.clone();
        Some(next)
    }
}

/// Parses the adapter's `yyyy-MM-ddTHH:mm:ssZ` into epoch milliseconds.
fn parse_utc_millis(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    if b.len() < 19 {
        return None;
    }
    let num = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, mo, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (h, mi, sec) = (num(11..13)?, num(14..16)?, num(17..19)?);
    // Days from civil (Howard Hinnant's algorithm).
    let y = if mo <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 86_400 + h * 3_600 + mi * 60 + sec) * 1_000) as f64)
}

#[cfg(test)]
mod tests {
    #[test]
    fn parses_adapter_timestamps() {
        assert_eq!(super::parse_utc_millis("1970-01-01T00:00:00Z"), Some(0.0));
        assert_eq!(
            super::parse_utc_millis("2025-07-21T12:49:00Z"),
            Some(1_753_102_140_000.0)
        );
    }
}
