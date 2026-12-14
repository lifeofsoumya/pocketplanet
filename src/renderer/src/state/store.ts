import { create } from 'zustand'
import {
  AppSettings,
  CalendarEvent,
  HudState,
  NotchActivity,
  DEFAULT_SETTINGS,
  EMPTY_PLAYBACK_STATE,
  NotchTab,
  PinnedApp,
  PlaybackState,
  ShelfItem,
  NotchNotice,
  TimerState
} from '../../../shared/types'

/**
 * A queued notification; repeats from the same conversation stack up as `count`.
 *
 * Bursts (someone spamming a chat) are throttled: the first two messages are
 * shown as they come, after that only the counter ticks while `latest` holds
 * the newest one back, and the card switches to it once the chat goes quiet
 * (see NotificationCard). Agent notices always show straight away: their
 * status ("Needs you") is the point and they never come in floods.
 */
export interface QueuedNotice {
  /** Stable for the life of the entry, so swapping text doesn't remount the card. */
  key: string
  /** What the card shows. */
  notice: NotchNotice
  /** Newest arrival; differs from `notice` while it's being held back. */
  latest: NotchNotice
  count: number
  /** How many different messages this entry has put on screen. */
  shown: number
  /** When `notice` went on screen (or was queued). */
  shownAt: number
}

const IDLE_TIMER: TimerState = { status: 'idle', durationMs: 25 * 60_000, endsAt: 0, remainingMs: 0 }

const MAX_QUEUE = 8
const MAX_ACTIVITIES = 5
/** Messages shown live before a burst switches to just counting. */
const LIVE_MESSAGES = 2
/** A message on screen this briefly isn't replaced; the new one waits instead.
 *  Notification Center hands over several at once (we read it once a second),
 *  so without this the first of a batch would only flash. */
const MIN_READ_MS = 1200

function isAgentNotice(n: NotchNotice): boolean {
  return n.kind === 'claude-code' || n.kind === 'codex'
}

interface Store {
  isOpen: boolean
  activeTab: NotchTab
  playback: PlaybackState
  shelfItems: ShelfItem[]
  pinnedApps: PinnedApp[]
  settings: AppSettings
  /** Front of the queue is what the notch shows. */
  notices: QueuedNotice[]
  peekHover: boolean
  /** Volume/brightness popup; `at` restarts its fade-out timer. */
  hud: (HudState & { at: number }) | null
  /** Device and battery cards, meeting reminders. Front is what shows. */
  activities: NotchActivity[]
  /** Upcoming events (empty unless the calendar is on and allowed). */
  calendar: CalendarEvent[]
  setHud: (hud: HudState) => void
  clearHud: () => void
  pushActivity: (activity: NotchActivity) => void
  dismissActivity: () => void
  setCalendar: (events: CalendarEvent[]) => void
  timer: TimerState
  startTimer: (durationMs: number) => void
  pauseTimer: () => void
  resumeTimer: () => void
  /** Adds time to a running or paused countdown. */
  extendTimer: (ms: number) => void
  /** Back to idle from any state; also takes down the "time's up" card. */
  stopTimer: () => void
  /** The countdown reached zero. */
  finishTimer: () => void
  pushNotice: (notice: NotchNotice) => void
  /** Put the held-back newest message of the front entry on screen. */
  settleNotice: () => void
  dismissNotice: () => void
  setPeekHover: (hovering: boolean) => void
  setOpen: (open: boolean) => void
  setTab: (tab: NotchTab) => void
  setPlayback: (state: PlaybackState) => void
  setShelfItems: (items: ShelfItem[]) => void
  setPinnedApps: (items: PinnedApp[]) => void
  setSettings: (settings: AppSettings) => void
}

export const useStore = create<Store>((set) => ({
  isOpen: false,
  activeTab: 'music',
  playback: EMPTY_PLAYBACK_STATE,
  shelfItems: [],
  pinnedApps: [],
  settings: DEFAULT_SETTINGS,
  notices: [],
  peekHover: false,
  hud: null,
  activities: [],
  calendar: [],
  timer: IDLE_TIMER,
  startTimer: (durationMs) =>
    set((s) => ({
      timer: { status: 'running', durationMs, endsAt: Date.now() + durationMs, remainingMs: durationMs },
      activities: s.activities.filter((a) => a.kind !== 'timer')
    })),
  pauseTimer: () =>
    set((s) =>
      s.timer.status === 'running'
        ? { timer: { ...s.timer, status: 'paused', remainingMs: Math.max(0, s.timer.endsAt - Date.now()) } }
        : {}
    ),
  resumeTimer: () =>
    set((s) =>
      s.timer.status === 'paused' ? { timer: { ...s.timer, status: 'running', endsAt: Date.now() + s.timer.remainingMs } } : {}
    ),
  extendTimer: (ms) =>
    set((s) => {
      const t = s.timer
      if (t.status === 'running') return { timer: { ...t, durationMs: t.durationMs + ms, endsAt: t.endsAt + ms } }
      if (t.status === 'paused') return { timer: { ...t, durationMs: t.durationMs + ms, remainingMs: t.remainingMs + ms } }
      return {}
    }),
  stopTimer: () =>
    set((s) => ({
      timer: { ...IDLE_TIMER, durationMs: s.timer.durationMs },
      activities: s.activities.filter((a) => a.kind !== 'timer')
    })),
  finishTimer: () =>
    set((s) => {
      if (s.timer.status !== 'running') return {}
      const now = Date.now()
      const done: NotchActivity = { id: `timer:${now}`, kind: 'timer', durationMs: s.timer.durationMs, atMs: now }
      return {
        timer: { ...s.timer, status: 'done', remainingMs: 0 },
        // Straight to the front: an alarm shouldn't wait behind a device card.
        activities: [done, ...s.activities.filter((a) => a.kind !== 'timer')].slice(0, MAX_ACTIVITIES)
      }
    }),
  setHud: (hud) => set({ hud: { ...hud, at: Date.now() } }),
  clearHud: () => set({ hud: null }),
  pushActivity: (activity) =>
    set((s) => {
      // Same id: an update (battery level arrived), not a second card.
      const same = s.activities.findIndex((a) => a.id === activity.id)
      if (same >= 0) {
        const activities = s.activities.slice()
        activities[same] = activity
        return { activities }
      }
      // Only the newest power state matters, and a device that flapped
      // shouldn't queue up connect/disconnect/connect.
      const rest = s.activities.filter((a, i) => {
        if (i === 0) return true
        if (activity.kind === 'power') return a.kind !== 'power'
        if (activity.kind === 'device' && a.kind === 'device') return a.name !== activity.name
        return true
      })
      return { activities: [...rest, activity].slice(-MAX_ACTIVITIES) }
    }),
  dismissActivity: () =>
    set((s) => {
      // Letting the "time's up" card go (or it timing out) silences the alarm too.
      const timerDone = s.activities[0]?.kind === 'timer' && s.timer.status === 'done'
      return {
        activities: s.activities.slice(1),
        ...(timerDone ? { timer: { ...IDLE_TIMER, durationMs: s.timer.durationMs } } : {})
      }
    }),
  setCalendar: (calendar) => set({ calendar }),
  pushNotice: (notice) =>
    set((s) => {
      const same = s.notices.findIndex(
        (q) => q.notice.thread === notice.thread && q.notice.kind === notice.kind && q.notice.bundleId === notice.bundleId
      )
      const now = Date.now()
      if (same >= 0) {
        const q = s.notices[same]
        const showNow =
          isAgentNotice(notice) || (q.shown < LIVE_MESSAGES && now - q.shownAt >= MIN_READ_MS)
        const notices = s.notices.slice()
        notices[same] = showNow
          ? { ...q, notice, latest: notice, count: q.count + 1, shown: q.shown + 1, shownAt: now }
          : { ...q, latest: notice, count: q.count + 1 }
        return { notices }
      }
      const entry: QueuedNotice = { key: notice.id, notice, latest: notice, count: 1, shown: 1, shownAt: now }
      return { notices: [...s.notices, entry].slice(-MAX_QUEUE) }
    }),
  settleNotice: () =>
    set((s) => {
      const q = s.notices[0]
      if (!q || q.latest.id === q.notice.id) return {}
      const notices = s.notices.slice()
      notices[0] = { ...q, notice: q.latest, shown: q.shown + 1, shownAt: Date.now() }
      return { notices }
    }),
  dismissNotice: () =>
    set((s) => {
      const notices = s.notices.slice(1)
      // A chat that piled up while waiting its turn opens on its newest message.
      const next = notices[0]
      if (next && next.latest.id !== next.notice.id) {
        notices[0] = { ...next, notice: next.latest, shown: next.shown + 1, shownAt: Date.now() }
      }
      return { notices }
    }),
  setPeekHover: (peekHover) => set({ peekHover }),
  setOpen: (open) => set({ isOpen: open }),
  setTab: (tab) => set({ activeTab: tab }),
  setPlayback: (playback) => set({ playback }),
  setShelfItems: (shelfItems) => set({ shelfItems }),
  setPinnedApps: (pinnedApps) => set({ pinnedApps }),
  setSettings: (settings) => set({ settings })
}))
