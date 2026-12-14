import { useEffect, useState } from 'react'
import { useStore } from '../state/store'
import { ACTIVITY_CARD_SIZE } from '../../../shared/layout'
import type { CalendarEvent, DeviceBattery, NotchActivity } from '../../../shared/types'
import { BatteryIcon, DeviceIcon, VideoIcon, batteryColor } from './activityIcons'
import { relativeStart } from './ClosedPill'
import { TimerIcon } from './icons'
import { TIMER_COLOR, formatDuration } from '../utils/timer'

const STRIP_HEIGHT = 32
const PAD_X = 20
const wingStyle = { fontSize: 10.5, color: 'rgba(255,255,255,0.5)', whiteSpace: 'nowrap' as const }

type DeviceActivity = Extract<NotchActivity, { kind: 'device' }>
type MeetingActivity = Extract<NotchActivity, { kind: 'meeting' }>
type TimerActivity = Extract<NotchActivity, { kind: 'timer' }>

/** The lowest level is the one that matters (an AirPod about to die). */
function lowestLevel(b: DeviceBattery | null): number | null {
  if (!b) return null
  const levels = [b.main, b.left, b.right].filter((v): v is number => v !== null)
  return levels.length ? Math.min(...levels) : null
}

function batteryDetail(b: DeviceBattery | null): string {
  if (!b) return ''
  if (b.left !== null || b.right !== null) {
    return [
      b.left !== null && `L ${b.left}%`,
      b.right !== null && `R ${b.right}%`,
      b.case !== null && `Case ${b.case}%`
    ]
      .filter(Boolean)
      .join('  ·  ')
  }
  return b.main !== null ? `Battery ${b.main}%` : ''
}

export function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function joinMeeting(event: CalendarEvent): void {
  if (event.meetingUrl && event.id !== 'preview') window.api.openUrl(event.meetingUrl)
}

export function JoinButton({
  event,
  compact = false,
  onJoin
}: {
  event: CalendarEvent
  compact?: boolean
  onJoin?: () => void
}): JSX.Element {
  return (
    <button
      title={event.meetingService ? `Join on ${event.meetingService}` : 'Join'}
      onClick={(e) => {
        e.stopPropagation()
        joinMeeting(event)
        onJoin?.()
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 5,
        padding: compact ? '3px 9px' : '5px 11px',
        borderRadius: 999,
        background: '#30d158',
        color: '#04210d',
        fontSize: compact ? 10.5 : 11.5,
        fontWeight: 650,
        flexShrink: 0
      }}
    >
      <VideoIcon size={compact ? 11 : 12} />
      Join
    </button>
  )
}

function DismissButton({ onClick }: { onClick: () => void }): JSX.Element {
  return (
    <button
      title="Dismiss"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      style={{
        width: 18,
        height: 18,
        borderRadius: '50%',
        background: 'rgba(255,255,255,0.14)',
        color: 'rgba(255,255,255,0.8)',
        fontSize: 12,
        lineHeight: '18px',
        textAlign: 'center'
      }}
    >
      ×
    </button>
  )
}

function Frame({
  left,
  right,
  children,
  onClick
}: {
  left: React.ReactNode
  right: React.ReactNode
  children: React.ReactNode
  onClick?: () => void
}): JSX.Element {
  const size = ACTIVITY_CARD_SIZE
  return (
    <div
      onClick={onClick}
      style={{
        position: 'absolute',
        top: 0,
        left: '50%',
        width: size.width,
        height: size.height,
        marginLeft: -size.width / 2,
        cursor: 'default',
        display: 'flex',
        flexDirection: 'column'
      }}
    >
      <div
        style={{
          height: STRIP_HEIGHT,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: `0 ${PAD_X}px`
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>{left}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>{right}</span>
      </div>
      <div style={{ display: 'flex', gap: 10, padding: `2px ${PAD_X}px 0`, alignItems: 'center' }}>{children}</div>
    </div>
  )
}

const titleStyle = {
  fontSize: 12.5,
  lineHeight: '16px',
  fontWeight: 600,
  color: '#fff',
  whiteSpace: 'nowrap' as const,
  overflow: 'hidden',
  textOverflow: 'ellipsis'
}
const detailStyle = {
  fontSize: 11,
  lineHeight: '15px',
  color: 'rgba(255,255,255,0.6)',
  whiteSpace: 'nowrap' as const,
  overflow: 'hidden',
  textOverflow: 'ellipsis'
}

function DeviceCard({ activity }: { activity: DeviceActivity }): JSX.Element {
  const peekHover = useStore((s) => s.peekHover)
  const dismiss = useStore((s) => s.dismissActivity)
  const off = activity.event === 'disconnected'
  const level = lowestLevel(activity.battery)
  const label = activity.event === 'output' ? 'Sound output' : off ? 'Disconnected' : 'Connected'
  const detail = off ? 'Disconnected' : batteryDetail(activity.battery) || (activity.event === 'output' ? 'Playing here now' : 'Connected')

  return (
    <Frame
      onClick={dismiss}
      left={<span style={{ ...wingStyle, color: off ? 'rgba(255,255,255,0.45)' : '#0a84ff' }}>{label}</span>}
      right={
        peekHover ? (
          <DismissButton onClick={dismiss} />
        ) : level !== null && !off ? (
          <>
            <span style={{ fontSize: 11, fontWeight: 600, color: batteryColor(level, false) }}>{level}%</span>
            <BatteryIcon size={20} percent={level} color={batteryColor(level, false)} />
          </>
        ) : null
      }
    >
      <div
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          background: 'rgba(255,255,255,0.1)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: off ? 'rgba(255,255,255,0.45)' : '#fff',
          flexShrink: 0
        }}
      >
        <DeviceIcon type={activity.deviceType} size={17} />
      </div>
      <div style={{ minWidth: 0, flex: 1, opacity: off ? 0.6 : 1 }}>
        <div style={titleStyle}>{activity.name}</div>
        <div style={detailStyle}>{detail}</div>
      </div>
    </Frame>
  )
}

function MeetingCard({ activity }: { activity: MeetingActivity }): JSX.Element {
  const peekHover = useStore((s) => s.peekHover)
  const dismiss = useStore((s) => s.dismissActivity)
  const { event } = activity
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(timer)
  }, [])

  const open = (): void => {
    if (event.id !== 'preview') window.api.calendar.openApp()
    dismiss()
  }
  const sub = [`${formatTime(event.startMs)} – ${formatTime(event.endMs)}`, event.meetingService ?? event.location]
    .filter(Boolean)
    .join('  ·  ')

  return (
    <Frame
      onClick={open}
      left={<span style={wingStyle}>{event.calendar || 'Calendar'}</span>}
      right={
        peekHover ? (
          <DismissButton onClick={dismiss} />
        ) : (
          <span style={{ fontSize: 11, fontWeight: 600, color: '#ff9f0a' }}>{relativeStart(event.startMs, now)}</span>
        )
      }
    >
      <div style={{ width: 4, height: 30, borderRadius: 2, background: event.color, flexShrink: 0 }} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={titleStyle}>{event.title || 'Untitled event'}</div>
        <div style={detailStyle}>{sub}</div>
      </div>
      {event.meetingUrl && <JoinButton event={event} onJoin={dismiss} />}
    </Frame>
  )
}

function TimerCard({ activity }: { activity: TimerActivity }): JSX.Element {
  const peekHover = useStore((s) => s.peekHover)
  const stopTimer = useStore((s) => s.stopTimer)
  const startTimer = useStore((s) => s.startTimer)

  const button = (primary: boolean) => ({
    padding: '5px 12px',
    borderRadius: 999,
    fontSize: 11.5,
    fontWeight: 650,
    flexShrink: 0,
    background: primary ? TIMER_COLOR : 'rgba(255,255,255,0.12)',
    color: primary ? '#2b1600' : 'rgba(255,255,255,0.85)'
  })

  return (
    <Frame
      onClick={stopTimer}
      left={<span style={{ ...wingStyle, color: TIMER_COLOR }}>Timer</span>}
      right={
        peekHover ? (
          <DismissButton onClick={stopTimer} />
        ) : (
          <span className="pp-pulse" style={{ fontSize: 11, fontWeight: 600, color: TIMER_COLOR }}>
            00:00
          </span>
        )
      }
    >
      <div
        className="pp-pulse"
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          background: 'rgba(255,159,10,0.18)',
          color: TIMER_COLOR,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0
        }}
      >
        <TimerIcon size={17} />
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={titleStyle}>Time&rsquo;s up</div>
        <div style={detailStyle}>{formatDuration(activity.durationMs)} timer</div>
      </div>
      <button
        title="Run the same timer again"
        onClick={(e) => {
          e.stopPropagation()
          startTimer(activity.durationMs)
        }}
        style={button(false)}
      >
        Repeat
      </button>
      <button
        onClick={(e) => {
          e.stopPropagation()
          stopTimer()
        }}
        style={button(true)}
      >
        Stop
      </button>
    </Frame>
  )
}

export default function ActivityCard({ activity }: { activity: NotchActivity }): JSX.Element | null {
  if (activity.kind === 'device') return <DeviceCard activity={activity} />
  if (activity.kind === 'meeting') return <MeetingCard activity={activity} />
  if (activity.kind === 'timer') return <TimerCard activity={activity} />
  return null
}
