import { useEffect, useRef } from 'react'
import { animate, motion, useMotionValue, useReducedMotion, useTransform, type MotionValue } from 'framer-motion'
import { buildRimPath } from './notchPath'

// Edge light for the notch: a faint silver rim and a slight lift of the
// black while the panel is open, so it reads against a black wallpaper, and
// a single streak of light that runs around the edge when the panel opens
// or a card drops down.
//
// Cost: the rim is one SVG path that follows the shell's own outline. It is
// only redrawn while the shape is springing or a streak is running; at rest
// nothing animates. The streak is a dash on that same path. Its
// stroke-dashoffset is tweened for about a second, then stops.

const SILVER = '#e2e6ef'
// Visible width, in px, of each line. The clip-path cuts at the stroke's
// centreline, so only the inner half of each stroke is drawn.
const RIM_W = 1
const CORE_W = 1
const GLOW_W = 2.5
// Dash lengths as fractions of the whole outline (the paths use
// pathLength="1"). The glow is a wider, dimmer and longer dash centred on
// the core, which gives the streak soft ends without an SVG blur filter.
const CORE_LEN = 0.12
const GLOW_LEN = 0.24
// The streak starts just before the start of the outline and ends just past
// its end, so it slides in from one top corner and out of the other.
const FROM = -0.15
const TO = 1.15
const SWEEP = { duration: 1.05, ease: [0.45, 0, 0.25, 1] as [number, number, number, number], delay: 0.06 }

// Each dash is centred on progress `p`. The gap of 2 outline lengths makes
// sure the next dash in the pattern never comes into view.
const dashArray = (len: number): string => `${len} 2`
const dashOffset = (len: number, p: number): number => len / 2 - p

type Size = { width: number; height: number }

/** Sits under the panel's contents: lifts the black slightly toward the edges. */
export function NotchLift({ visible, size }: { visible: boolean; size: Size }): JSX.Element {
  // Laid out at the final open size and revealed by the shell's clip-path,
  // like the panel contents, so the gradient isn't repainted on every frame
  // of the resize.
  return (
    <div
      aria-hidden
      style={{
        position: 'absolute',
        top: 0,
        left: '50%',
        width: size.width,
        height: size.height,
        marginLeft: -size.width / 2,
        pointerEvents: 'none',
        opacity: visible ? 1 : 0,
        transition: 'opacity 0.28s ease',
        background:
          'linear-gradient(to top, rgba(214,220,234,0.025), rgba(214,220,234,0) 24%),' +
          'radial-gradient(ellipse 78% 120% at 50% 0%, rgba(214,220,234,0) 60%, rgba(214,220,234,0.028) 100%)'
      }}
    />
  )
}

/**
 * Sits above the contents. The rim is shown while `rim` is true. The streak
 * runs once each time `sweepKey` changes to a new value other than null.
 */
export function NotchRim({
  width,
  height,
  bottomRadius,
  rim,
  sweepKey
}: {
  width: MotionValue<number>
  height: MotionValue<number>
  bottomRadius: MotionValue<number>
  rim: boolean
  sweepKey: string | null
}): JSX.Element {
  const reduceMotion = useReducedMotion()
  const d = useTransform([width, height, bottomRadius], ([w, h, br]: number[]) => buildRimPath(w, h, br))
  const progress = useMotionValue(FROM)

  const rimRef = useRef<SVGPathElement>(null)
  const coreRef = useRef<SVGPathElement>(null)
  const glowRef = useRef<SVGPathElement>(null)
  const streakRef = useRef<SVGGElement>(null)

  // Write the outline straight to the DOM so React doesn't re-render on each frame of the spring.
  useEffect(() => {
    const paint = (path: string): void => {
      rimRef.current?.setAttribute('d', path)
      coreRef.current?.setAttribute('d', path)
      glowRef.current?.setAttribute('d', path)
    }
    paint(d.get())
    return d.on('change', paint)
  }, [d])

  useEffect(() => {
    const paint = (p: number): void => {
      coreRef.current?.setAttribute('stroke-dashoffset', String(dashOffset(CORE_LEN, p)))
      glowRef.current?.setAttribute('stroke-dashoffset', String(dashOffset(GLOW_LEN, p)))
    }
    paint(progress.get())
    return progress.on('change', paint)
  }, [progress])

  useEffect(() => {
    const streak = streakRef.current
    if (!streak) return
    if (sweepKey === null || reduceMotion) {
      progress.set(FROM)
      streak.style.visibility = 'hidden'
      return
    }
    progress.set(FROM)
    streak.style.visibility = 'visible'
    const controls = animate(progress, TO, {
      ...SWEEP,
      onComplete: () => {
        streak.style.visibility = 'hidden'
      }
    })
    return () => controls.stop()
  }, [sweepKey, reduceMotion, progress])

  return (
    <motion.svg
      aria-hidden
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width,
        height,
        overflow: 'visible',
        pointerEvents: 'none'
      }}
    >
      <defs>
        {/* Vertical fade: nothing at the screen edge, brightest along the
            bottom. The rim seems to come out of the bezel, and the streak
            appears and disappears at the top corners. */}
        <linearGradient id="pp-rim-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={SILVER} stopOpacity="0" />
          <stop offset="0.3" stopColor={SILVER} stopOpacity="0.045" />
          <stop offset="1" stopColor={SILVER} stopOpacity="0.15" />
        </linearGradient>
        {/* Left-to-right falloff for the rim: full strength across the left
            half, fading smoothly to nothing by the right edge, so the light
            seems to fall on the notch from the left. */}
        <linearGradient id="pp-rim-falloff" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.5" stopColor="#ffffff" />
          <stop offset="0.95" stopColor="#000000" />
        </linearGradient>
        <mask id="pp-rim-mask" maskContentUnits="objectBoundingBox">
          <rect x="0" y="0" width="1" height="1" fill="url(#pp-rim-falloff)" />
        </mask>
        <linearGradient id="pp-streak-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.28" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0.95" />
        </linearGradient>
      </defs>
      <path
        ref={rimRef}
        fill="none"
        stroke="url(#pp-rim-grad)"
        strokeWidth={RIM_W * 2}
        mask="url(#pp-rim-mask)"
        style={{ opacity: rim ? 1 : 0, transition: 'opacity 0.28s ease' }}
      />
      <g ref={streakRef} style={{ visibility: 'hidden' }}>
        <path
          ref={glowRef}
          fill="none"
          stroke="url(#pp-streak-grad)"
          strokeOpacity={0.03}
          strokeWidth={GLOW_W * 2}
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={dashArray(GLOW_LEN)}
        />
        <path
          ref={coreRef}
          fill="none"
          stroke="url(#pp-streak-grad)"
          strokeOpacity={0.15}
          strokeWidth={CORE_W * 2}
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={dashArray(CORE_LEN)}
        />
      </g>
    </motion.svg>
  )
}
