import { useStore } from '../state/store'
import { useDominantColor } from '../hooks/useDominantColor'
import Visualizer from './Visualizer'
import { BatteryIcon, BoltIcon, CalendarIcon, DeviceIcon, SpeakerIcon, SunIcon, batteryColor } from './activityIcons'
import { IDLE_SIZE } from '../../../shared/layout'
import type { CalendarEvent, HudState, NotchActivity, TimerState } from '../../../shared/types'
import { TimerIcon } from './icons'
import { TIMER_COLOR, formatCountdown, useTimerRemaining } from '../utils/timer'

/** What the closed notch shows when it isn't a card hanging down. */
export type PillView =
  | { type: 'idle' }
  | { type: 'music' }
  | { type: 'hud'; hud: HudState }
  | { type: 'power'; activity: Extract<NotchActivity, { kind: 'power' }> }
  | { type: 'meeting'; event: CalendarEvent; now: number }
  | { type: 'timer'; timer: TimerState }

const WING_PAD = 14

/** Left and right of the camera: nothing readable goes in the middle. */
function Wings({ width, left, right }: { width: number; left: React.ReactNode; right: React.ReactNode }): JSX.Element {
  const wing = Math.max(0, (width - IDLE_SIZE.width) / 2 - WING_PAD)
  return (
    <div
      className="pp-fade-in"
      style={{
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: `0 ${WING_PAD}px`
      }}
    >
      <div style={{ width: wing, display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>{left}</div>
      <div style={{ width: wing, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, minWidth: 0 }}>
        {right}
      </div>
    </div>
  )
}

export function LevelBar({ value, dim }: { value: number; dim: boolean }): JSX.Element {
  return (
    <div style={{ flex: 1, height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.18)', overflow: 'hidden' }}>
      <div
        style={{
          width: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`,
          height: '100%',
          borderRadius: 3,
          background: dim ? 'rgba(255,255,255,0.4)' : '#fff',
          transition: 'width 120ms ease-out'
        }}
      />
    </div>
  )
}

export function HudIcon({ hud, size = 16 }: { hud: HudState; size?: number }): JSX.Element {
  if (hud.kind === 'brightness') return <SunIcon size={size} level={hud.value} />
  // Headphones and AirPods show as themselves, so it's clear where the sound goes.
  if (hud.output === 'airpods' || hud.output === 'headphones') {
    return (
      <span style={{ opacity: hud.muted ? 0.45 : 1, display: 'flex' }}>
        <DeviceIcon type={hud.output} size={size} />
      </span>
    )
  }
  return <SpeakerIcon size={size} level={hud.value} muted={hud.muted} />
}

export function relativeStart(startMs: number, now: number): string {
  const mins = Math.round((startMs - now) / 60000)
  if (mins <= 0) return 'now'
  if (mins < 60) return `in ${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `in ${h}h ${m}m` : `in ${h}h`
}

const pct = { fontSize: 11.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums' as const }

/** Its own component so only the countdown re-renders each second, not the notch. */
function TimerWings({ timer, width }: { timer: TimerState; width: number }): JSX.Element {
  const remaining = useTimerRemaining(timer)
  const paused = timer.status === 'paused'
  return (
    <Wings
      width={width}
      left={
        <span style={{ color: TIMER_COLOR, display: 'flex', opacity: paused ? 0.5 : 1 }}>
          <TimerIcon size={14} />
        </span>
      }
      right={
        <span className={paused ? 'pp-pulse' : undefined} style={{ ...pct, color: TIMER_COLOR }}>
          {formatCountdown(remaining)}
        </span>
      }
    />
  )
}

export default function ClosedPill({ view, width }: { view: PillView; width: number }): JSX.Element | null {
  const playback = useStore((s) => s.playback)
  const accentColor = useDominantColor(playback.artworkDataUrl)

  switch (view.type) {
    case 'hud': {
      const { hud } = view
      return (
        <Wings
          key="hud"
          width={width}
          left={<HudIcon hud={hud} />}
          right={<LevelBar value={hud.muted ? 0 : hud.value} dim={hud.muted} />}
        />
      )
    }
    case 'power': {
      const a = view.activity
      const plugged = a.event === 'plugged' || a.event === 'full'
      const color = plugged ? '#30d158' : batteryColor(a.percent, false)
      return (
        <Wings
          key={`power-${a.id}`}
          width={width}
          left={
            plugged ? (
              <span style={{ color: '#30d158', display: 'flex' }}>
                <BoltIcon size={15} />
              </span>
            ) : (
              <span style={{ fontSize: 10.5, color: a.event === 'low' ? color : 'rgba(255,255,255,0.55)' }}>
                {a.event === 'low' ? 'Low' : 'Battery'}
              </span>
            )
          }
          right={
            <>
              <span style={{ ...pct, color }}>{a.percent}%</span>
              <BatteryIcon size={22} percent={a.percent} charging={plugged} color={color} />
            </>
          }
        />
      )
    }
    case 'meeting': {
      const { event, now } = view
      return (
        <Wings
          key={`meeting-${event.id}`}
          width={width}
          left={
            <span style={{ color: event.color, display: 'flex' }}>
              <CalendarIcon size={14} />
            </span>
          }
          right={<span style={{ ...pct, color: '#fff' }}>{relativeStart(event.startMs, now)}</span>}
        />
      )
    }
    case 'timer':
      return <TimerWings key="timer" timer={view.timer} width={width} />
    case 'music':
      return (
        <div
          className="pp-fade-in"
          style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 12px' }}
        >
          <div style={{ width: 20, height: 20, borderRadius: 5, overflow: 'hidden', flexShrink: 0, background: '#000000' }}>
            {playback.artworkDataUrl && (
              <img src={playback.artworkDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            )}
          </div>
          <Visualizer playing={playback.playing} color={accentColor} />
        </div>
      )
    default:
      return null
  }
}
