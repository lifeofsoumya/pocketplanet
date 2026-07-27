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

export type NotchTab = 'music' | 'shelf' | 'notes' | 'mirror'

export interface NotchOpenPayload {
  tab?: NotchTab
}

// Music is always shown, so it has no visibility toggle of its own.
export interface AppSettings {
  showShelfTab: boolean
  showNotesTab: boolean
  showMirrorTab: boolean
  showAppShortcuts: boolean
  smoothOpen: boolean
}

export const DEFAULT_SETTINGS: AppSettings = {
  showShelfTab: true,
  showNotesTab: true,
  showMirrorTab: true,
  showAppShortcuts: false,
  smoothOpen: true
}
