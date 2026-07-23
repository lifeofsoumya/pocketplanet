import { useEffect } from 'react'
import { AnimatePresence, motion, useMotionValue, useTransform, animate } from 'framer-motion'
import { useStore } from '../state/store'
import { IDLE_SIZE, LIVE_SIZE, OPEN_SIZE } from '../../../shared/layout'
import TabBar from './TabBar'
import MusicView from './MusicView'
import ShelfView from './ShelfView'
import NotesView from './NotesView'
import MirrorView from './MirrorView'
import ClosedPill from './ClosedPill'

// Lower stiffness + a damping ratio just under critical (~0.88) reads as a
// smooth, weighty glide rather than a snappy/bouncy resize.
const SPRING = { type: 'spring', stiffness: 220, damping: 26, mass: 1 } as const

// Concave radius at the top corners — this is what makes the shape look
// like it grows out of the screen edge instead of meeting it at a hard 90°
// angle. The top corners curve *inward* (the shape narrows right at y=0),
// then the bottom corners round outward normally.
const TOP_RADIUS = 6

function buildNotchPath(width: number, height: number, bottomRadius: number): string {
  const w = Math.max(width, 1)
  const h = Math.max(height, 1)
  const tr = Math.max(0, Math.min(TOP_RADIUS, w / 2, h / 2))
  const br = Math.max(0, Math.min(bottomRadius, w / 2 - tr, h - tr))
  return (
    `M 0 0 ` +
    `Q ${tr} 0 ${tr} ${tr} ` +
    `L ${tr} ${h - br} ` +
    `Q ${tr} ${h} ${tr + br} ${h} ` +
    `L ${w - tr - br} ${h} ` +
    `Q ${w - tr} ${h} ${w - tr} ${h - br} ` +
    `L ${w - tr} ${tr} ` +
    `Q ${w - tr} 0 ${w} 0 ` +
    `L 0 0 Z`
  )
}

// Open/close is decided by the main process polling the real cursor
// position (see src/main/hover.ts) — this component only reflects that
// state, it doesn't drive it. Mouse events still work normally on the
// buttons/sliders below because main flips setIgnoreMouseEvents(false)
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
  const size = isOpen ? OPEN_SIZE : isLive ? LIVE_SIZE : IDLE_SIZE
  const bottomRadius = isOpen ? 30 : 10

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

  return (
    <motion.div
      className="notch-shell"
      style={{
        width,
        height,
        clipPath,
        background: '#000000',
        pointerEvents: 'auto',
        display: 'flex',
        flexDirection: 'column'
      }}
    >
      <AnimatePresence mode="wait" initial={false}>
        {isOpen ? (
          <motion.div
            key="open"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: 0.1, duration: 0.2 } }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              minHeight: 0
            }}
          >
            <TabBar />
            <div style={{ flex: 1, minHeight: 0 }}>
              {activeTab === 'music' && <MusicView />}
              {activeTab === 'shelf' && <ShelfView />}
              {activeTab === 'notes' && <NotesView />}
              {activeTab === 'mirror' && <MirrorView />}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="closed"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: 0.06, duration: 0.16 } }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            style={{ flex: 1, minHeight: 0 }}
          >
            <ClosedPill />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
