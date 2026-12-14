export interface PlaybackState {
  bundleIdentifier: string
  title: string
  artist: string
  album: string
  duration: number
  elapsedTime: number
  timestamp: number
  playing: boolean
  playbackRate: number
  shuffleMode: number | null
  repeatMode: number | null
  artworkDataUrl: string | null
}

export const EMPTY_PLAYBACK_STATE: PlaybackState = {
  bundleIdentifier: '',
  title: '',
  artist: '',
  album: '',
  duration: 0,
  elapsedTime: 0,
  timestamp: 0,
  playing: false,
  playbackRate: 0,
  shuffleMode: null,
  repeatMode: null,
  artworkDataUrl: null
}

// MRCommand IDs used by mediaremote-adapter's "send" function
export const MRCommand = {
  play: 0,
  pause: 1,
  togglePlayPause: 2,
  stop: 3,
  nextTrack: 4,
  previousTrack: 5
} as const

export interface ShelfItem {
  id: string
  path: string
  name: string
  isDirectory: boolean
  iconDataUrl: string | null
}

export interface PinnedApp {
  id: string
  slot: number
  path: string
  name: string
  iconDataUrl: string | null
}

export type NotchTab = 'music' | 'shelf' | 'calendar' | 'notes' | 'timer' | 'mirror'

export interface NotchOpenPayload {
  tab?: NotchTab
}

// Music is always shown, so it has no visibility toggle of its own.
export interface AppSettings {
  showShelfTab: boolean
  showNotesTab: boolean
  showMirrorTab: boolean
  showTimerTab: boolean
  showAppShortcuts: boolean
  smoothOpen: boolean
  notificationsEnabled: boolean
  /** Lowercased bundle ids whose notifications are mirrored. */
  notificationApps: string[]
  hideSensitiveNotifications: boolean
  claudeCodeEnabled: boolean
  codexEnabled: boolean
  /** Volume and brightness popups in the notch instead of macOS's own (needs Accessibility). */
  hudEnabled: boolean
  powerActivity: boolean
  deviceActivity: boolean
  calendarEnabled: boolean
  meetingReminders: boolean
}

export const DEFAULT_SETTINGS: AppSettings = {
  showShelfTab: true,
  showNotesTab: true,
  showMirrorTab: true,
  showTimerTab: true,
  showAppShortcuts: false,
  smoothOpen: true,
  notificationsEnabled: true,
  notificationApps: [],
  hideSensitiveNotifications: true,
  claudeCodeEnabled: true,
  codexEnabled: true,
  hudEnabled: false,
  powerActivity: true,
  deviceActivity: true,
  calendarEnabled: false,
  meetingReminders: true
}

export interface NotchNotice {
  id: string
  /** app: mirrored from Notification Center. claude: the Claude app. claude-code / codex: an agent hook event. */
  kind: 'app' | 'claude' | 'claude-code' | 'codex'
  bundleId: string
  appName: string
  appPath: string | null
  title: string
  subtitle: string
  body: string
  thread: string
  /** Coding agents only. */
  status: 'done' | 'input' | null
  iconDataUrl: string | null
  dateMs: number
}

export interface NotificationStatus {
  access: 'granted' | 'denied' | 'unknown'
  hooksInstalled: boolean
  codexHooksInstalled: boolean
  /** Codex CLI has been used on this Mac. */
  codexAvailable: boolean
}

export interface KnownApp {
  bundleId: string
  name: string
  iconDataUrl: string | null
  enabled: boolean
}

/** What the volume/brightness popup in the notch shows. */
export interface HudState {
  kind: 'volume' | 'brightness'
  /** 0…1 */
  value: number
  muted: boolean
  /** Output device name (volume only). */
  device: string | null
  output: OutputKind | null
}

export type OutputKind = 'speaker' | 'headphones' | 'airpods' | 'display' | 'airplay'

export type DeviceType =
  | 'airpods'
  | 'headphones'
  | 'speaker'
  | 'mouse'
  | 'keyboard'
  | 'trackpad'
  | 'gamepad'
  | 'phone'
  | 'display'
  | 'airplay'
  | 'other'

export interface DeviceBattery {
  main: number | null
  left: number | null
  right: number | null
  case: number | null
}

export interface CalendarEvent {
  id: string
  title: string
  startMs: number
  endMs: number
  location: string
  calendar: string
  /** #rrggbb */
  color: string
  meetingUrl: string | null
  meetingService: string | null
}

/**
 * Something that happened, shown briefly in the closed notch. A repeat with
 * the same id updates it (a device's battery level arrives a moment later).
 */
export type NotchActivity =
  | {
      id: string
      kind: 'device'
      /** output: sound moved to a non-Bluetooth device (USB, display, AirPlay). */
      event: 'connected' | 'disconnected' | 'output'
      name: string
      deviceType: DeviceType
      battery: DeviceBattery | null
      atMs: number
    }
  | {
      id: string
      kind: 'power'
      event: 'plugged' | 'unplugged' | 'low' | 'full'
      percent: number
      charging: boolean
      atMs: number
    }
  | { id: string; kind: 'meeting'; event: CalendarEvent; atMs: number }
  /** A countdown from the Timer tab reached zero. */
  | { id: string; kind: 'timer'; durationMs: number; atMs: number }

/** The Timer tab's countdown. Lives in the store so it keeps running with the panel closed. */
export interface TimerState {
  status: 'idle' | 'running' | 'paused' | 'done'
  /** What it was set to. */
  durationMs: number
  /** Wall-clock end while running. */
  endsAt: number
  /** Time left while paused. */
  remainingMs: number
}

export interface SystemStatus {
  accessibility: boolean
  hudActive: boolean
  hasBattery: boolean
  calendar: 'notDetermined' | 'restricted' | 'denied' | 'granted' | 'writeOnly'
}
