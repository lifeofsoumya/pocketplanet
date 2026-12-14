import { useEffect, useState } from 'react'
import type { TimerState } from '../../../shared/types'

export const TIMER_COLOR = '#ff9f0a'

/** Time left right now, whatever state the timer is in. */
export function timerRemaining(t: TimerState, now = Date.now()): number {
  if (t.status === 'running') return Math.max(0, t.endsAt - now)
  if (t.status === 'paused') return t.remainingMs
  if (t.status === 'done') return 0
  return t.durationMs
}

/** mm:ss, with minutes allowed past 59 (a 90-minute timer reads 90:00). */
export function formatCountdown(ms: number): string {
  // Round up so it reads 00:01 for the last second, not 00:00.
  const total = Math.ceil(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** Short form for tight spots: "25m", "1h 30m". */
export function formatDuration(ms: number): string {
  const mins = Math.round(ms / 60000)
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

/**
 * Re-renders on each whole second of the countdown while it runs. Lined up
 * with the end time rather than a free-running interval, so the display ticks
 * over exactly when the seconds change.
 */
export function useTimerRemaining(t: TimerState): number {
  const [now, setNow] = useState(Date.now())
  const running = t.status === 'running'
  useEffect(() => {
    if (!running) return
    let timeout: ReturnType<typeof setTimeout>
    const tick = (): void => {
      const current = Date.now()
      setNow(current)
      const left = t.endsAt - current
      timeout = setTimeout(tick, left > 0 ? ((left - 1) % 1000) + 1 : 1000)
    }
    tick()
    return () => clearTimeout(timeout)
  }, [running, t.endsAt])
  return timerRemaining(t, running ? now : undefined)
}
