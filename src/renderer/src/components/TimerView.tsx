import { useEffect, useMemo, useRef, useState } from 'react'
import { animate, motion, useMotionValue, useTransform, type AnimationPlaybackControls } from 'framer-motion'
import { useStore } from '../state/store'
import { TIMER_COLOR, formatCountdown, useTimerRemaining } from '../utils/timer'

// The dial: one tick per minute, a numbered tick every five.
const MIN_MINUTES = 1
const MAX_MINUTES = 180
const PX_PER_MIN = 11
const TICK_HEIGHT = 24
const LABEL_HEIGHT = 14
/** Under this much pointer travel a press is a click (jump to that tick), not a drag. */
const CLICK_SLOP = 3
/** Wheel/trackpad scrolling settles onto a whole minute once it pauses this long. */
const WHEEL_SETTLE_MS = 140

const clamp = (m: number): number => Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, m))
const TICKS = Array.from({ length: MAX_MINUTES + 1 }, (_, m) => m)

function PillButton({
  children,
  onClick,
  primary = false,
  title
}: {
  children: React.ReactNode
  onClick: () => void
  primary?: boolean
  title?: string
}): JSX.Element {
  return (
    <button
      title={title}
      onClick={onClick}
      style={{
        height: 30,
        padding: '0 15px',
        borderRadius: 999,
        fontSize: 12.5,
        fontWeight: 600,
        whiteSpace: 'nowrap',
        background: primary ? 'rgba(255,159,10,0.28)' : 'rgba(255,255,255,0.1)',
        color: primary ? '#ffd9a3' : 'rgba(255,255,255,0.8)',
        transition: 'background 0.15s'
      }}
    >
      {children}
    </button>
  )
}

export default function TimerView(): JSX.Element {
  const timer = useStore((s) => s.timer)
  const startTimer = useStore((s) => s.startTimer)
  const pauseTimer = useStore((s) => s.pauseTimer)
  const resumeTimer = useStore((s) => s.resumeTimer)
  const extendTimer = useStore((s) => s.extendTimer)
  const stopTimer = useStore((s) => s.stopTimer)
  const remaining = useTimerRemaining(timer)

  const idle = timer.status === 'idle'
  // Whole minutes picked on the dial; the last pick is remembered (in the store).
  const [picked, setPicked] = useState(() => clamp(Math.round(timer.durationMs / 60000)))

  // Where the dial sits, in minutes (fractional mid-drag). Idle it follows
  // the pick; otherwise it shows the time left, sliding down as it runs.
  const pos = useMotionValue(idle ? picked : remaining / 60000)
  const x = useTransform(pos, (p) => -p * PX_PER_MIN)
  const anim = useRef<AnimationPlaybackControls | null>(null)

  const setPos = (to: number, opts: Record<string, unknown> = { type: 'spring', stiffness: 400, damping: 40 }): void => {
    anim.current?.stop()
    anim.current = animate(pos, to, opts as never)
  }

  // Running: glide to each new second's position over that second.
  useEffect(() => {
    if (idle) return
    const target = remaining / 60000
    if (timer.status === 'running') setPos(target, { duration: 1, ease: 'linear' })
    else setPos(target)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idle, remaining, timer.status])

  // Back to idle (stopped, or the alarm dismissed): the dial returns to the pick.
  useEffect(() => {
    if (idle) setPos(picked)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idle])

  // Brightness follows whole minutes only, so a drag doesn't re-render every tick each frame.
  const [lit, setLit] = useState(Math.round(pos.get()))
  useEffect(() => pos.on('change', (p) => setLit(Math.round(p))), [pos])

  useEffect(() => () => anim.current?.stop(), [])

  // ----- Dial input (idle only) -----
  const rulerRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; pos: number; moved: boolean } | null>(null)
  const wheelSettle = useRef<ReturnType<typeof setTimeout> | null>(null)

  const commit = (m: number): void => {
    const v = clamp(Math.round(m))
    setPicked(v)
    useStore.setState((s) => ({ timer: { ...s.timer, durationMs: v * 60000 } }))
  }

  const settle = (velocity = 0): void => {
    anim.current?.stop()
    anim.current = animate(pos, pos.get(), {
      type: 'inertia',
      velocity,
      power: 0.5,
      timeConstant: 220,
      min: MIN_MINUTES,
      max: MAX_MINUTES,
      bounceStiffness: 400,
      bounceDamping: 40,
      modifyTarget: (t: number) => clamp(Math.round(t)),
      onComplete: () => commit(pos.get())
    } as never)
  }

  const onPointerDown = (e: React.PointerEvent): void => {
    if (!idle) return
    anim.current?.stop()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, pos: pos.get(), moved: false }
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    if (Math.abs(dx) > CLICK_SLOP) d.moved = true
    if (d.moved) pos.set(Math.min(MAX_MINUTES + 2, Math.max(MIN_MINUTES - 2, d.pos - dx / PX_PER_MIN)))
  }
  const onPointerUp = (e: React.PointerEvent): void => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.moved) {
      settle(pos.getVelocity())
      return
    }
    // A click: jump to the tick under the pointer.
    const rect = rulerRef.current?.getBoundingClientRect()
    if (!rect) return
    const target = clamp(Math.round(pos.get() + (e.clientX - (rect.left + rect.width / 2)) / PX_PER_MIN))
    setPos(target)
    commit(target)
  }
  const onWheel = (e: React.WheelEvent): void => {
    if (!idle) return
    // Trackpads swipe sideways; mouse wheels only scroll vertically.
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    anim.current?.stop()
    pos.set(clamp(pos.get() + delta / PX_PER_MIN))
    if (wheelSettle.current) clearTimeout(wheelSettle.current)
    wheelSettle.current = setTimeout(() => settle(), WHEEL_SETTLE_MS)
  }
  useEffect(() => () => {
    if (wheelSettle.current) clearTimeout(wheelSettle.current)
  }, [])

  const ticks = useMemo(
    () =>
      TICKS.map((m) => {
        const major = m % 5 === 0
        const current = m === lit
        const passed = m <= lit
        return (
          <div
            key={m}
            style={{
              position: 'absolute',
              left: m * PX_PER_MIN,
              top: 0,
              width: 0,
              height: '100%',
              pointerEvents: 'none'
            }}
          >
            {major && (
              <span
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  transform: 'translateX(-50%)',
                  fontSize: 11,
                  lineHeight: `${LABEL_HEIGHT}px`,
                  fontWeight: 650,
                  fontVariantNumeric: 'tabular-nums',
                  color: TIMER_COLOR,
                  opacity: passed ? 1 : 0.4
                }}
              >
                {m}
              </span>
            )}
            <div
              style={{
                position: 'absolute',
                top: LABEL_HEIGHT + 4,
                left: major ? -1.5 : -0.75,
                width: major ? 3 : 1.5,
                height: TICK_HEIGHT,
                borderRadius: 2,
                background: current ? '#fff3dc' : TIMER_COLOR,
                opacity: current ? 1 : passed ? (major ? 0.85 : 0.6) : major ? 0.4 : 0.25
              }}
            />
          </div>
        )
      }),
    [lit]
  )

  const status = timer.status
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', padding: '4px 0 10px' }}>
      <div
        ref={rulerRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        style={{
          position: 'relative',
          height: LABEL_HEIGHT + 4 + TICK_HEIGHT + 9,
          flexShrink: 0,
          overflow: 'hidden',
          cursor: idle ? 'ew-resize' : 'default',
          touchAction: 'none',
          WebkitMaskImage: 'linear-gradient(90deg, transparent 2%, #000 22%, #000 78%, transparent 98%)',
          maskImage: 'linear-gradient(90deg, transparent 2%, #000 22%, #000 78%, transparent 98%)'
        }}
      >
        <motion.div style={{ position: 'absolute', left: '50%', top: 0, height: LABEL_HEIGHT + 4 + TICK_HEIGHT, x }}>
          {ticks}
        </motion.div>
        {/* The pointer under the dial's centre. */}
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 0,
            marginLeft: -6,
            width: 0,
            height: 0,
            borderLeft: '6px solid transparent',
            borderRight: '6px solid transparent',
            borderBottom: `7px solid ${TIMER_COLOR}`
          }}
        />
      </div>

      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 28px 0 24px',
          minHeight: 0
        }}
      >
        <div style={{ display: 'flex', gap: 6 }}>
          {status === 'idle' && (
            <PillButton primary onClick={() => startTimer(picked * 60000)}>
              Start Timer
            </PillButton>
          )}
          {status === 'running' && (
            <>
              <PillButton primary onClick={pauseTimer}>
                Pause
              </PillButton>
              <PillButton onClick={() => extendTimer(60000)} title="Add a minute">
                +1 min
              </PillButton>
              <PillButton onClick={stopTimer}>Cancel</PillButton>
            </>
          )}
          {status === 'paused' && (
            <>
              <PillButton primary onClick={resumeTimer}>
                Resume
              </PillButton>
              <PillButton onClick={stopTimer}>Cancel</PillButton>
            </>
          )}
          {status === 'done' && (
            <>
              <PillButton primary onClick={stopTimer}>
                Stop
              </PillButton>
              <PillButton onClick={() => startTimer(timer.durationMs)}>Repeat</PillButton>
            </>
          )}
        </div>

        <span
          className={status === 'done' || status === 'paused' ? 'pp-pulse' : undefined}
          style={{
            fontSize: 38,
            fontWeight: 400,
            letterSpacing: -0.5,
            fontVariantNumeric: 'tabular-nums',
            color: TIMER_COLOR,
            lineHeight: 1
          }}
        >
          {formatCountdown(status === 'idle' ? clamp(lit) * 60000 : remaining)}
        </span>
      </div>
    </div>
  )
}
