import { useEffect } from 'react'
import { useStore } from './state/store'
import NotchShell from './components/NotchShell'
import { AppSettings, NotchTab } from '../../shared/types'

// A reminder card drops down this long before a meeting starts.
const REMIND_BEFORE_MS = 5 * 60_000
// …or right away if the app only learns about it within this long after.
const REMIND_LATE_MS = 60_000
/** Events already reminded about, so each one gets a single card. */
const reminded = new Set<string>()
// The alarm repeats this often until the card is dismissed (which it is,
// automatically, after a minute; see activityMs in NotchShell).
const ALARM_EVERY_MS = 2500
const ALARM_SOUND = 'Glass'
// …and gives up after this long even if nobody's around to stop it.
const ALARM_MAX_MS = 60_000

function isTabVisible(tab: NotchTab, settings: AppSettings): boolean {
  if (tab === 'shelf') return settings.showShelfTab
  if (tab === 'notes') return settings.showNotesTab
  if (tab === 'mirror') return settings.showMirrorTab
  if (tab === 'calendar') return settings.calendarEnabled
  if (tab === 'timer') return settings.showTimerTab
  return true // music is always shown
}

export default function App(): JSX.Element {
  const setPlayback = useStore((s) => s.setPlayback)
  const setShelfItems = useStore((s) => s.setShelfItems)
  const setPinnedApps = useStore((s) => s.setPinnedApps)
  const setSettings = useStore((s) => s.setSettings)
  const setOpen = useStore((s) => s.setOpen)
  const setTab = useStore((s) => s.setTab)
  const pushNotice = useStore((s) => s.pushNotice)
  const setPeekHover = useStore((s) => s.setPeekHover)
  const isOpen = useStore((s) => s.isOpen)
  const activeTab = useStore((s) => s.activeTab)
  const settings = useStore((s) => s.settings)
  const setHud = useStore((s) => s.setHud)
  const pushActivity = useStore((s) => s.pushActivity)
  const setCalendar = useStore((s) => s.setCalendar)
  const calendar = useStore((s) => s.calendar)
  const timerStatus = useStore((s) => s.timer.status)
  const timerEndsAt = useStore((s) => s.timer.endsAt)
  const finishTimer = useStore((s) => s.finishTimer)

  useEffect(() => {
    window.api.calendar.get().then(setCalendar)
    const offHud = window.api.activity.onHud(setHud)
    const offActivity = window.api.activity.onNew(pushActivity)
    const offCalendar = window.api.calendar.onChanged(setCalendar)
    return () => {
      offHud()
      offActivity()
      offCalendar()
    }
  }, [setHud, pushActivity, setCalendar])

  // Meeting reminders: checked every 15 s against the events Rust keeps
  // up to date.
  const remindersOn = settings.calendarEnabled && settings.meetingReminders
  useEffect(() => {
    if (!remindersOn) return
    const check = (): void => {
      const now = Date.now()
      for (const event of calendar) {
        const lead = event.startMs - now
        if (lead <= REMIND_BEFORE_MS && lead > -REMIND_LATE_MS && !reminded.has(event.id)) {
          reminded.add(event.id)
          pushActivity({ id: `meeting:${event.id}`, kind: 'meeting', event, atMs: now })
        }
      }
    }
    check()
    const timer = setInterval(check, 15000)
    return () => clearInterval(timer)
  }, [remindersOn, calendar, pushActivity])

  // The countdown. JS timers can stall while the Mac sleeps, so a slow
  // wall-clock check backs up the precise one.
  useEffect(() => {
    if (timerStatus !== 'running') return
    const check = (): void => {
      if (Date.now() >= timerEndsAt) finishTimer()
    }
    const exact = setTimeout(finishTimer, Math.max(0, timerEndsAt - Date.now()))
    const backup = setInterval(check, 5000)
    return () => {
      clearTimeout(exact)
      clearInterval(backup)
    }
  }, [timerStatus, timerEndsAt, finishTimer])

  useEffect(() => {
    window.api.timer.setRunning(timerStatus === 'running')
  }, [timerStatus])

  // Time's up: ring until someone stops it.
  useEffect(() => {
    if (timerStatus !== 'done') return
    window.api.timer.playSound(ALARM_SOUND)
    const ring = setInterval(() => window.api.timer.playSound(ALARM_SOUND), ALARM_EVERY_MS)
    const quiet = setTimeout(() => clearInterval(ring), ALARM_MAX_MS)
    return () => {
      clearInterval(ring)
      clearTimeout(quiet)
    }
  }, [timerStatus])

  // Shelf needs the panel pinned open — otherwise it collapses the moment
  // you look away to go drag a file in from Finder. Every other tab keeps
  // the normal hover-to-close behavior.
  useEffect(() => {
    window.api.notch.setPinned(isOpen && activeTab === 'shelf')
  }, [isOpen, activeTab])

  // If the tab you're on gets hidden from Settings while you're on it, fall
  // back to Music rather than leaving the panel stuck on a tab with no
  // button pointing at it anymore.
  useEffect(() => {
    if (!isTabVisible(activeTab, settings)) setTab('music')
  }, [activeTab, settings, setTab])

  useEffect(() => {
    window.api.media.getState().then(setPlayback)
    window.api.shelf.getAll().then(setShelfItems)
    window.api.apps.getAll().then(setPinnedApps)
    window.api.settings.get().then(setSettings)

    const offMedia = window.api.media.onStateChanged(setPlayback)
    const offShelf = window.api.shelf.onChanged(setShelfItems)
    const offApps = window.api.apps.onChanged(setPinnedApps)
    const offSettings = window.api.settings.onChanged(setSettings)
    const offForceOpen = window.api.notch.onForceOpen(({ tab }) => {
      if (tab) setTab(tab)
      setOpen(true)
    })
    const offForceClose = window.api.notch.onForceClose(() => setOpen(false))
    const offNotice = window.api.notifications.onNew(pushNotice)
    const offPeekHover = window.api.notch.onPeekHover(setPeekHover)

    return () => {
      offMedia()
      offShelf()
      offApps()
      offSettings()
      offForceOpen()
      offForceClose()
      offNotice()
      offPeekHover()
    }
  }, [setPlayback, setShelfItems, setPinnedApps, setSettings, setOpen, setTab, pushNotice, setPeekHover])

  return <NotchShell />
}
