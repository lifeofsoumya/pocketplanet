import { useEffect, useState } from 'react'
import { motion, useMotionValue, useTransform, animate } from 'framer-motion'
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

// How long the expanded panel's contents stay mounted after it starts
// closing — just past the end of the fade-out below. They do have to come out
// eventually: unmounting is what releases the Mirror tab's camera.
const OPEN_UNMOUNT_DELAY = 220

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
      <div
        className="notch-layer"
        style={{
          opacity: isOpen ? 0 : 1,
          transitionDelay: isOpen ? '0ms' : '60ms',
          pointerEvents: isOpen ? 'none' : 'auto'
        }}
      >
        <ClosedPill />
      </div>

      <div
        className="notch-layer"
        style={{
          display: 'flex',
          flexDirection: 'column',
          opacity: isOpen ? 1 : 0,
          transitionDelay: isOpen ? '100ms' : '0ms',
          pointerEvents: isOpen ? 'auto' : 'none'
        }}
      >
        {openContentMounted && (
          <>
            <TabBar />
            <div style={{ flex: 1, minHeight: 0 }}>
              {activeTab === 'music' && <MusicView />}
              {activeTab === 'shelf' && <ShelfView />}
              {activeTab === 'notes' && <NotesView />}
              {activeTab === 'mirror' && <MirrorView />}
            </div>
          </>
        )}
      </div>
    </motion.div>
  )
}
