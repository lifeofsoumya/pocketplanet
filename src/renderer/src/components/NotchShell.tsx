import { useEffect, useState } from 'react'
import { motion, useMotionValue, useTransform, animate } from 'framer-motion'
import { useStore } from '../state/store'
import {
  ACTIVITY_CARD_SIZE,
  HUD_SIZE,
  IDLE_SIZE,
  LIVE_SIZE,
  MIRROR_OPEN_SIZE,
  OPEN_SIZE,
  WING_SIZE,
  isCompactNotice,
  peekSize
} from '../../../shared/layout'
import type { CalendarEvent, NotchActivity } from '../../../shared/types'
import TabBar from './TabBar'
import MusicView from './MusicView'
import ShelfView from './ShelfView'
import NotesView from './NotesView'
import MirrorView from './MirrorView'
import CalendarView from './CalendarView'
import TimerView from './TimerView'
import ClosedPill, { HudIcon, LevelBar, PillView } from './ClosedPill'
import NotificationCard from './NotificationCard'
import ActivityCard from './ActivityCard'
import type { QueuedNotice } from '../state/store'
import { buildNotchPath } from './notchPath'
import { NotchLift, NotchRim } from './NotchGlare'

// Lower stiffness + a damping ratio just under critical (~0.88) reads as a
// smooth, weighty glide rather than a snappy/bouncy resize.
const SPRING = { type: 'spring', stiffness: 220, damping: 26, mass: 1 } as const

// How long the expanded panel's contents stay mounted after it starts
// closing — just past the end of the fade-out below. They do have to come out
// eventually: unmounting is what releases the Mirror tab's camera.
const OPEN_UNMOUNT_DELAY = 220

// The volume/brightness popup fades this long after the last change.
const HUD_MS = 1600
// How long each kind of activity stays up (paused while hovered).
function activityMs(a: NotchActivity): number {
  if (a.kind === 'meeting') return 15000
  if (a.kind === 'timer') return 60000
  if (a.kind === 'power') return a.event === 'low' ? 6000 : a.event === 'unplugged' ? 2500 : 3500
  return a.event === 'disconnected' ? 2500 : 4500
}
// Something that happened while the panel was open isn't news any more
// by the time it closes. Meeting reminders and a ringing timer still are.
const STALE_MS = 30000
// The next meeting takes over the closed notch this long before it starts,
// and keeps it until shortly after.
const MEETING_LEAD_MS = 10 * 60_000
const MEETING_TAIL_MS = 2 * 60_000

function liveMeeting(events: CalendarEvent[], now: number): CalendarEvent | null {
  return events.find((e) => e.startMs - now <= MEETING_LEAD_MS && now < e.startMs + MEETING_TAIL_MS) ?? null
}

function useNow(ms: number): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(timer)
  }, [ms])
  return now
}

type Card = { type: 'notice'; queued: QueuedNotice } | { type: 'activity'; activity: NotchActivity }

// Open/close is decided by the Rust side tracking the real cursor
// position (see src-tauri/src/lib.rs) — this component only reflects that
// state, it doesn't drive it. Mouse events still work normally on the
// buttons/sliders below because Rust turns click-through off
// the moment the cursor enters this shape's bounds.
export default function NotchShell(): JSX.Element {
  const isOpen = useStore((s) => s.isOpen)
  const activeTab = useStore((s) => s.activeTab)
  // "Live" means actively playing — not merely a track being loaded. A
  // loaded-but-paused track collapses back to the idle width (hidden behind
  // the notch) instead of sitting there expanded with a frozen visualizer.
  const isLive = useStore((s) => Boolean(s.playback.title) && s.playback.playing)

  // idle: narrower than the physical notch, fully hidden behind it.
  // live: something's playing — same height as idle, wider so the
  //       artwork/visualizer peek out on either side of the notch.
  // open: hovered/clicked — the full expanded panel.
  // A notification hangs from the closed notch; while the panel is open they
  // wait in the queue and show once it closes.
  const notices = useStore((s) => s.notices)
  const hud = useStore((s) => s.hud)
  const clearHud = useStore((s) => s.clearHud)
  const activities = useStore((s) => s.activities)
  const dismissActivity = useStore((s) => s.dismissActivity)
  const calendar = useStore((s) => s.calendar)
  const peekHover = useStore((s) => s.peekHover)
  const countdown = useStore((s) => s.timer)
  const now = useNow(15000)

  // What the closed notch shows, most urgent first: the volume/brightness
  // popup (you're pressing keys right now), notifications, device and
  // battery activity (time's up included), a running timer, the next
  // meeting, music, nothing.
  const frontActivity = activities[0] ?? null
  const meeting = liveMeeting(calendar, now)
  let card: Card | null = null
  let pill: PillView = { type: 'idle' }
  if (!isOpen) {
    if (hud) pill = { type: 'hud', hud }
    else if (notices[0]) card = { type: 'notice', queued: notices[0] }
    else if (frontActivity?.kind === 'power') pill = { type: 'power', activity: frontActivity }
    else if (frontActivity) card = { type: 'activity', activity: frontActivity }
    else if (countdown.status === 'running' || countdown.status === 'paused') pill = { type: 'timer', timer: countdown }
    else if (meeting) pill = { type: 'meeting', event: meeting, now }
    else if (isLive) pill = { type: 'music' }
  }
  const current = card?.type === 'notice' ? card.queued : null
  // The glare streak runs once each time this key changes: on hover-open, and
  // for each new notification or activity card. Switching tabs inside the
  // open panel, or a battery update to a card already showing, keeps the
  // same key, so the streak doesn't run again.
  const sweepKey = isOpen
    ? 'open'
    : card?.type === 'notice'
      ? `notice:${card.queued.key}`
      : card?.type === 'activity'
        ? `activity:${card.activity.id}`
        : null

  const openSize = activeTab === 'mirror' ? MIRROR_OPEN_SIZE : OPEN_SIZE
  const peek = current ? peekSize(current.notice.bundleId) : card ? ACTIVITY_CARD_SIZE : null
  const compactPeek = current ? isCompactNotice(current.notice.bundleId) : false
  const pillSize =
    pill.type === 'hud'
      ? HUD_SIZE
      : pill.type === 'power' || pill.type === 'meeting' || pill.type === 'timer'
        ? WING_SIZE
        : pill.type === 'music'
          ? LIVE_SIZE
          : IDLE_SIZE
  const size = isOpen ? openSize : peek ?? pillSize
  const bottomRadius = isOpen ? 30 : peek ? (compactPeek ? 16 : 22) : 10

  // Rust hit-tests the hover against these: a card becomes clickable, the
  // wings of a live activity open the panel like the notch itself does.
  const peekW = peek?.width ?? null
  const peekH = peek?.height ?? null
  useEffect(() => {
    window.api.notch.setPeek(peekW !== null && peekH !== null ? { width: peekW, height: peekH } : null)
  }, [peekW, peekH])
  useEffect(() => {
    window.api.notch.setClosedSize({ width: pillSize.width, height: pillSize.height })
  }, [pillSize.width, pillSize.height])
  useEffect(() => {
    window.api.notch.setOpenSize({ width: openSize.width, height: openSize.height })
  }, [openSize.width, openSize.height])

  // The HUD fades a moment after the last key press.
  const hudAt = hud?.at ?? null
  useEffect(() => {
    if (hudAt === null) return
    const timer = setTimeout(clearHud, Math.max(0, HUD_MS - (Date.now() - hudAt)))
    return () => clearTimeout(timer)
  }, [hudAt, clearHud])

  // The front activity's clock runs only while it's actually on screen,
  // and stops while the pointer is on its card.
  const activityShown =
    frontActivity !== null &&
    ((card?.type === 'activity' && card.activity.id === frontActivity.id) ||
      (pill.type === 'power' && pill.activity.id === frontActivity.id))
  const frontId = frontActivity?.id ?? null
  useEffect(() => {
    if (!activityShown || !frontActivity) return
    if (frontActivity.kind !== 'meeting' && frontActivity.kind !== 'timer' && Date.now() - frontActivity.atMs > STALE_MS) {
      dismissActivity()
      return
    }
    if (peekHover && card?.type === 'activity') return
    const timer = setTimeout(dismissActivity, activityMs(frontActivity))
    return () => clearTimeout(timer)
    // A battery update to the same card doesn't restart the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activityShown, frontId, peekHover, dismissActivity])

  // Keep the last card drawn while the shape shrinks back, so it fades
  // instead of vanishing mid-animation.
  const [shownCard, setShownCard] = useState<Card | null>(card)
  useEffect(() => {
    if (card) {
      setShownCard(card)
      return
    }
    const timer = setTimeout(() => setShownCard(null), OPEN_UNMOUNT_DELAY)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.type === 'notice' ? card.queued : card?.activity])

  // Driven imperatively (rather than the declarative `animate` prop) so the
  // clip-path shape can be recomputed every frame from the same live
  // width/height values as they spring toward their target — otherwise the
  // concave corners would lag a frame behind and visibly swim during resize.
  const width = useMotionValue(size.width)
  const height = useMotionValue(size.height)
  const bottomR = useMotionValue(bottomRadius)
  const clipPath = useTransform([width, height, bottomR], ([w, h, br]: number[]) =>
    `path("${buildNotchPath(w, h, br)}")`
  )

  useEffect(() => {
    const controls = [
      animate(width, size.width, SPRING),
      animate(height, size.height, SPRING),
      animate(bottomR, bottomRadius, SPRING)
    ]
    return () => controls.forEach((c) => c.stop())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height, bottomRadius])

  // Only the expanded panel's *contents* mount and unmount; the layer holding
  // them stays in the tree either way, so its opacity always has a previous
  // frame to transition from (a freshly mounted element has nothing to
  // animate away from and would just pop in).
  const [openContentMounted, setOpenContentMounted] = useState(isOpen)
  useEffect(() => {
    if (isOpen) {
      setOpenContentMounted(true)
      return
    }
    const timer = setTimeout(() => setOpenContentMounted(false), OPEN_UNMOUNT_DELAY)
    return () => clearTimeout(timer)
  }, [isOpen])

  return (
    <motion.div
      className="notch-shell"
      style={{
        width,
        height,
        clipPath,
        background: '#000000',
        pointerEvents: 'auto',
        position: 'relative'
      }}
    >
      {/* The pill and the expanded panel are stacked layers that cross-fade
          with plain CSS (see .notch-layer), NOT an AnimatePresence swap.
          AnimatePresence in `mode="wait"` only reveals the incoming child once
          the outgoing one reports its exit finished — and framer-motion's
          presence bookkeeping counts every `layout`/`layoutId` component in
          the subtree without ever un-counting one that unmounts on its own.
          The app-launcher icons are exactly that: switch tabs while the panel
          is open and their entries are orphaned mid-exit, so the swap never
          completes. The panel then never handed back to the pill — the notch
          collapsed to its playing width with nothing drawn inside it, for the
          rest of the session, and the Mirror tab's camera stayed live because
          its view never unmounted. Cross-fading two always-present layers has
          no such handshake to get stuck in: whatever `isOpen` says, the
          layers' resting opacities are already correct, and the transition is
          only there to make getting to them look nice. */}
      <NotchLift visible={isOpen} size={openSize} />

      <div
        className="notch-layer"
        style={{
          opacity: isOpen || card ? 0 : 1,
          transitionDelay: isOpen || card ? '0ms' : '60ms',
          pointerEvents: isOpen || card ? 'none' : 'auto'
        }}
      >
        <ClosedPill view={pill} width={pillSize.width} />
      </div>

      <div
        className="notch-layer"
        style={{
          opacity: card ? 1 : 0,
          transitionDelay: card ? '60ms' : '0ms',
          pointerEvents: card ? 'auto' : 'none'
        }}
      >
        {shownCard?.type === 'notice' && (
          <NotificationCard
            key={shownCard.queued.key}
            queued={shownCard.queued}
            waiting={Math.max(0, notices.length - 1)}
          />
        )}
        {shownCard?.type === 'activity' && <ActivityCard key={shownCard.activity.id} activity={shownCard.activity} />}
      </div>

      <div
        className="notch-layer"
        style={{
          opacity: isOpen ? 1 : 0,
          transitionDelay: isOpen ? '40ms' : '0ms',
          pointerEvents: isOpen ? 'auto' : 'none'
        }}
      >
        {/* Laid out at the final open size, centred, and revealed by the
            shell's clip-path as it grows — rather than stretching with the
            shell. Otherwise every frame of the resize spring re-lays out the
            whole panel (tabs, artwork, sliders, camera preview), which is
            what made opening stutter in WebKit. */}
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: '50%',
            width: openSize.width,
            height: openSize.height,
            marginLeft: -openSize.width / 2,
            display: 'flex',
            flexDirection: 'column'
          }}
        >
          {openContentMounted && (
            <>
              <TabBar />
              <div style={{ flex: 1, minHeight: 0 }}>
                {activeTab === 'music' && <MusicView />}
                {activeTab === 'shelf' && <ShelfView />}
                {activeTab === 'calendar' && <CalendarView />}
                {activeTab === 'notes' && <NotesView />}
                {activeTab === 'timer' && <TimerView />}
                {activeTab === 'mirror' && <MirrorView />}
              </div>
            </>
          )}
        </div>
        {/* Volume/brightness while the panel is open: a slim bar along its
            bottom edge instead of resizing the panel. */}
        {isOpen && hud && (
          <div
            className="pp-fade-in"
            style={{
              position: 'absolute',
              bottom: 8,
              left: '50%',
              width: 200,
              marginLeft: -100,
              height: 26,
              borderRadius: 13,
              background: 'rgba(40,40,42,0.96)',
              boxShadow: '0 4px 14px rgba(0,0,0,0.5)',
              display: 'flex',
              alignItems: 'center',
              gap: 9,
              padding: '0 12px',
              pointerEvents: 'none'
            }}
          >
            <HudIcon hud={hud} size={14} />
            <LevelBar value={hud.muted ? 0 : hud.value} dim={hud.muted} />
          </div>
        )}
      </div>

      <NotchRim width={width} height={height} bottomRadius={bottomR} rim={isOpen} sweepKey={sweepKey} />
    </motion.div>
  )
}
