// The bridge between the React UI and the Rust side. It keeps the exact
// `window.api` shape the Electron preload used to expose, so components only
// changed where Electron-specific browser APIs (File paths, HTML5 file drops)
// had no Tauri equivalent.

import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type {
  AppSettings,
  CalendarEvent,
  HudState,
  NotchActivity,
  SystemStatus,
  KnownApp,
  NotchNotice,
  NotchTab,
  NotificationStatus,
  PinnedApp,
  PlaybackState,
  ShelfItem
} from '../../shared/types'

function on<T>(event: string, cb: (payload: T) => void): () => void {
  const pending = listen<T>(event, (e) => cb(e.payload))
  return () => {
    pending.then((unlisten) => unlisten())
  }
}

export const api = {
  notch: {
    onForceOpen: (cb: (payload: { tab?: NotchTab }) => void) => on('notch:force-open', cb),
    onForceClose: (cb: () => void) => on('notch:force-close', () => cb()),
    setPinned: (value: boolean) => invoke<void>('notch_set_pinned', { value }),
    collapse: () => invoke<void>('notch_collapse'),
    setEditingFocus: (focused: boolean) => invoke<void>('notch_set_editing_focus', { focused }),
    setPeek: (size: { width: number; height: number } | null) =>
      invoke<void>('notch_set_peek', { width: size?.width ?? null, height: size?.height ?? null }),
    onPeekHover: (cb: (hovering: boolean) => void) => on('notch:peek-hover', cb),
    /** What the closed notch draws when it isn't a clickable card, for hover hit-testing. */
    setClosedSize: (size: { width: number; height: number } | null) =>
      invoke<void>('notch_set_closed_size', { width: size?.width ?? null, height: size?.height ?? null }),
    /** The open panel's size, so the cursor leaving it (plus a small margin) closes it. */
    setOpenSize: (size: { width: number; height: number }) =>
      invoke<void>('notch_set_open_size', { width: size.width, height: size.height })
  },
  activity: {
    onHud: (cb: (hud: HudState) => void) => on('activity:hud', cb),
    onNew: (cb: (activity: NotchActivity) => void) => on('activity:new', cb),
    preview: (kind: 'volume' | 'brightness' | 'charging' | 'low' | 'airpods' | 'mouse' | 'meeting') =>
      invoke<void>('activity_preview', { kind })
  },
  system: {
    status: () => invoke<SystemStatus>('system_status'),
    requestAccessibility: () => invoke<void>('accessibility_request')
  },
  calendar: {
    get: () => invoke<CalendarEvent[]>('calendar_get'),
    onChanged: (cb: (events: CalendarEvent[]) => void) => on('calendar:changed', cb),
    requestAccess: () => invoke<void>('calendar_request_access'),
    openSettings: () => invoke<void>('calendar_open_settings'),
    openApp: () => invoke<void>('calendar_open_app')
  },
  openUrl: (url: string) => invoke<void>('open_url', { url }),
  timer: {
    /** Keeps App Nap off while a countdown runs, so it ends on time. */
    setRunning: (running: boolean) => invoke<void>('timer_set_running', { running }),
    /** A sound from /System/Library/Sounds, by name. */
    playSound: (name: string) => invoke<void>('play_system_sound', { name })
  },
  notifications: {
    onNew: (cb: (notice: NotchNotice) => void) => on('notifications:new', cb),
    status: () => invoke<NotificationStatus>('notifications_status'),
    knownApps: () => invoke<KnownApp[]>('notifications_known_apps'),
    openAccessSettings: () => invoke<void>('notifications_open_access_settings'),
    openApp: (notice: NotchNotice) =>
      invoke<void>('notifications_open_app', { path: notice.appPath, bundleId: notice.bundleId }),
    preview: (kind: 'app' | 'claude-code' | 'codex') => invoke<void>('notifications_preview', { kind }),
    setAgentHooks: (agent: 'claude' | 'codex', installed: boolean) =>
      invoke<NotificationStatus>('agent_hooks_set', { agent, installed })
  },
  media: {
    getState: () => invoke<PlaybackState>('media_get_state'),
    command: (cmd: 'toggle' | 'play' | 'pause' | 'next' | 'previous') => invoke<void>('media_command', { cmd }),
    seek: (seconds: number) => invoke<void>('media_seek', { seconds }),
    setShuffle: (mode: number) => invoke<void>('media_set_shuffle', { mode }),
    setRepeat: (mode: number) => invoke<void>('media_set_repeat', { mode }),
    onStateChanged: (cb: (state: PlaybackState) => void) => on('media:state-changed', cb)
  },
  shelf: {
    getAll: () => invoke<ShelfItem[]>('shelf_get_all'),
    addPaths: (paths: string[]) => invoke<ShelfItem[]>('shelf_add', { paths }),
    remove: (id: string) => invoke<void>('shelf_remove', { id }),
    open: (path: string) => invoke<void>('shelf_open', { path }),
    startDrag: (path: string) => invoke<void>('shelf_start_drag', { path }),
    onChanged: (cb: (items: ShelfItem[]) => void) => on('shelf:changed', cb)
  },
  camera: {
    requestAccess: () => invoke<boolean>('camera_request_access'),
    openSettings: () => invoke<void>('camera_open_settings')
  },
  apps: {
    getAll: () => invoke<PinnedApp[]>('apps_get_all'),
    add: (path: string, slot: number) => invoke<void>('apps_add', { path, slot }),
    remove: (id: string) => invoke<void>('apps_remove', { id }),
    reorder: (fromSlot: number, toSlot: number) => invoke<void>('apps_reorder', { fromSlot, toSlot }),
    pick: (slot: number) => invoke<void>('apps_pick', { slot }),
    launch: (path: string) => invoke<void>('apps_launch', { path }),
    onChanged: (cb: (items: PinnedApp[]) => void) => on('apps:changed', cb)
  },
  notes: {
    get: () => invoke<string>('notes_get'),
    set: (html: string) => invoke<void>('notes_set', { html })
  },
  settings: {
    get: () => invoke<AppSettings>('settings_get'),
    set: (patch: Partial<AppSettings>) => invoke<AppSettings>('settings_set', { patch }),
    openWindow: () => invoke<void>('settings_open_window'),
    onChanged: (cb: (settings: AppSettings) => void) => on('settings:changed', cb)
  }
}

export type PocketPlanetApi = typeof api

// ---------------------------------------------------------------------------
// File drops
//
// Tauri intercepts OS drags over the webview and reports real file paths plus
// a position (in CSS pixels on macOS) instead of firing HTML5 drop events.
// Elements opt in with `data-drop-zone`; the zone under the cursor receives
// `pp-dragover`, `pp-dragleave` and `pp-drop` (detail: { paths }) events.
// ---------------------------------------------------------------------------

export interface FileDropDetail {
  paths: string[]
}

function zoneAt(x: number, y: number): HTMLElement | null {
  const el = document.elementFromPoint(x, y)
  return (el?.closest('[data-drop-zone]') as HTMLElement | null) ?? null
}

export function installFileDrops(): void {
  let current: HTMLElement | null = null
  let paths: string[] = []

  const moveTo = (next: HTMLElement | null): void => {
    if (next === current) return
    current?.dispatchEvent(new CustomEvent('pp-dragleave'))
    current = next
    current?.dispatchEvent(new CustomEvent('pp-dragover'))
  }

  getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === 'enter') {
      paths = payload.paths
      moveTo(zoneAt(payload.position.x, payload.position.y))
    } else if (payload.type === 'over') {
      moveTo(zoneAt(payload.position.x, payload.position.y))
    } else if (payload.type === 'drop') {
      const zone = zoneAt(payload.position.x, payload.position.y)
      moveTo(null)
      const dropped = payload.paths.length ? payload.paths : paths
      if (zone && dropped.length) {
        zone.dispatchEvent(new CustomEvent<FileDropDetail>('pp-drop', { detail: { paths: dropped } }))
      }
      paths = []
    } else {
      moveTo(null)
      paths = []
    }
  })
}
