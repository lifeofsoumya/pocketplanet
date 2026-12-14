import { useEffect, useState } from 'react'
import { useStore } from '../state/store'
import type { CalendarEvent, SystemStatus } from '../../../shared/types'
import { CalendarIcon } from './activityIcons'
import { JoinButton, formatTime } from './ActivityCard'
import { relativeStart } from './ClosedPill'

const MAX_ROWS = 3

function dayLabel(ms: number, now: number): string | null {
  const d = new Date(ms)
  const today = new Date(now)
  if (d.toDateString() === today.toDateString()) return null
  const tomorrow = new Date(now + 86_400_000)
  if (d.toDateString() === tomorrow.toDateString()) return 'Tomorrow'
  return d.toLocaleDateString([], { weekday: 'short' })
}

function Row({ event, now }: { event: CalendarEvent; now: number }): JSX.Element {
  const live = now >= event.startMs && now < event.endMs
  const day = dayLabel(event.startMs, now)
  const soon = !live && event.startMs - now < 60 * 60_000
  return (
    <div
      onClick={() => window.api.calendar.openApp()}
      style={{ display: 'flex', alignItems: 'center', gap: 10, height: 28, cursor: 'default' }}
    >
      <div style={{ width: 3, height: 24, borderRadius: 2, background: event.color, flexShrink: 0 }} />
      <div style={{ width: 62, flexShrink: 0, fontSize: 11, color: 'rgba(255,255,255,0.6)', lineHeight: '13px' }}>
        {day && <div style={{ fontSize: 9.5, color: 'rgba(255,255,255,0.4)' }}>{day}</div>}
        {live ? <span style={{ color: '#30d158', fontWeight: 600 }}>Now</span> : formatTime(event.startMs)}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 12.5,
            fontWeight: 600,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {event.title || 'Untitled event'}
        </div>
        <div
          style={{
            fontSize: 10.5,
            color: 'rgba(255,255,255,0.45)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {[event.calendar, event.meetingService ?? event.location].filter(Boolean).join('  ·  ')}
        </div>
      </div>
      {soon && (
        <span style={{ fontSize: 11, fontWeight: 600, color: '#ff9f0a', flexShrink: 0 }}>
          {relativeStart(event.startMs, now)}
        </span>
      )}
      {event.meetingUrl && (live || event.startMs - now < 15 * 60_000) && <JoinButton event={event} compact />}
    </div>
  )
}

function Message({ text, action }: { text: string; action?: { label: string; onClick: () => void } }): JSX.Element {
  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        color: 'rgba(255,255,255,0.4)'
      }}
    >
      <CalendarIcon size={20} />
      <span style={{ fontSize: 11 }}>{text}</span>
      {action && (
        <button
          onClick={action.onClick}
          style={{
            fontSize: 11,
            padding: '4px 12px',
            borderRadius: 999,
            background: 'rgba(255,255,255,0.14)',
            color: 'rgba(255,255,255,0.9)'
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  )
}

export default function CalendarView(): JSX.Element {
  const events = useStore((s) => s.calendar)
  const [status, setStatus] = useState<SystemStatus['calendar'] | null>(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const refresh = (): void => {
      window.api.system.status().then((s) => setStatus(s.calendar))
    }
    refresh()
    const timer = setInterval(() => {
      setNow(Date.now())
      refresh()
    }, 15000)
    return () => clearInterval(timer)
  }, [])

  if (status === null) return <div />
  if (status === 'notDetermined') {
    return (
      <Message
        text="See your next meeting here, with a Join button"
        action={{
          label: 'Allow calendar access',
          onClick: () => {
            window.api.calendar.requestAccess()
            // The prompt is answered elsewhere; check back shortly.
            setTimeout(() => window.api.system.status().then((s) => setStatus(s.calendar)), 4000)
          }
        }}
      />
    )
  }
  if (status !== 'granted') {
    return (
      <Message
        text="PocketPlanet can't read your calendar"
        action={{ label: 'Open System Settings', onClick: () => window.api.calendar.openSettings() }}
      />
    )
  }

  const upcoming = events.filter((e) => e.endMs > now).slice(0, MAX_ROWS)
  if (upcoming.length === 0) return <Message text="Nothing coming up" />

  return (
    // The top padding keeps the first row clear of the camera housing, which
    // reaches a little below the tab bar (same clearance as Notes/Music).
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 2, padding: '10px 18px 6px' }}>
      {upcoming.map((e) => (
        <Row key={e.id} event={e} now={now} />
      ))}
    </div>
  )
}
