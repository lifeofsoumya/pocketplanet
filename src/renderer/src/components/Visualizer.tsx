const MAX_HEIGHT = 14
const MIN_SCALE = 0.22

// One entry per bar. Different durations + delays so the bars drift in and out
// of phase and read as organic rather than a synced pulse. Deliberately CSS
// keyframe driven, NOT requestAnimationFrame: the notch is a non-activating
// panel that's never the focused window, and Chromium throttles/pauses a
// background window's rAF loop once it goes idle — which froze the old
// JS-driven bars mid-song even while playback was live. CSS animations run on
// the compositor thread and keep going regardless of window focus.
const BARS = [
  { duration: 1.5, delay: -0.2 },
  { duration: 2.1, delay: -1.1 },
  { duration: 1.7, delay: -0.6 },
  { duration: 2.4, delay: -1.7 }
]

export default function Visualizer({
  playing,
  color
}: {
  playing: boolean
  color?: string | null
}): JSX.Element {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        height: MAX_HEIGHT
      }}
    >
      {BARS.map((bar, i) => (
        <span
          key={i}
          style={{
            width: 2.5,
            height: MAX_HEIGHT,
            borderRadius: 1,
            background: color
              ? `linear-gradient(to top, ${color}, #ffffff)`
              : 'rgba(255,255,255,0.85)',
            transformOrigin: 'center',
            transform: `scaleY(${MIN_SCALE})`,
            opacity: playing ? 1 : 0.35,
            animation: playing ? `pp-bar ${bar.duration}s ease-in-out ${bar.delay}s infinite` : 'none',
            transition: playing ? 'none' : 'transform 0.3s ease'
          }}
        />
      ))}
    </div>
  )
}
