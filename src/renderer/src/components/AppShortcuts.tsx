import { useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { useStore } from '../state/store'
import { useFileDrop } from '../hooks/useFileDrop'
import { PinnedApp } from '../../../shared/types'
import { PlusIcon } from './icons'

// Bento layout: row 1 is [app, app, placeholder(2-wide)], row 2 mirrors it
// as [placeholder(2-wide), app, app]. Only the 4 app cells are interactive.
const APP_CELLS = [
  { slot: 0, gridColumn: '1', gridRow: '1' },
  { slot: 1, gridColumn: '2', gridRow: '1' },
  { slot: 2, gridColumn: '3', gridRow: '2' },
  { slot: 3, gridColumn: '4', gridRow: '2' }
]

// How far the pointer has to travel before a press becomes a reorder drag
// rather than a click that launches the app.
const DRAG_THRESHOLD = 4

function slotAt(x: number, y: number): number | null {
  const el = document.elementFromPoint(x, y)?.closest('[data-app-slot]') as HTMLElement | null
  return el ? Number(el.dataset.appSlot) : null
}

function Slot({
  slot,
  gridColumn,
  gridRow,
  item,
  dragging,
  hoverTarget,
  onPress
}: {
  slot: number
  gridColumn: string
  gridRow: string
  item: PinnedApp | null
  dragging: boolean
  hoverTarget: boolean
  onPress: (e: React.PointerEvent, slot: number, item: PinnedApp) => void
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  // App bundles dragged in from Finder arrive as OS file drops.
  const fileOver = useFileDrop(ref, (paths) => {
    const app = paths.find((p) => p.endsWith('.app'))
    if (app) window.api.apps.add(app, slot)
  })
  const highlighted = fileOver || hoverTarget

  return (
    <div
      ref={ref}
      data-drop-zone="app-slot"
      data-app-slot={slot}
      style={{
        gridColumn,
        gridRow,
        aspectRatio: '1',
        border:
          item && !highlighted
            ? 'none'
            : `1.5px dashed ${highlighted ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.15)'}`,
        borderRadius: 10,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        overflow: 'hidden',
        transition: 'border-color 0.15s'
      }}
    >
      {item ? (
        <div
          onPointerDown={(e) => onPress(e, slot, item)}
          onContextMenu={(e) => {
            e.preventDefault()
            window.api.apps.remove(item.id)
          }}
          title={`${item.name} (right-click to remove)`}
          style={{
            width: '100%',
            height: '100%',
            cursor: 'pointer',
            touchAction: 'none',
            opacity: dragging ? 0.4 : 1
          }}
        >
          <motion.div
            layoutId={item.id}
            layout
            transition={{ type: 'spring', stiffness: 500, damping: 34 }}
            style={{ width: '100%', height: '100%' }}
          >
            <img
              src={item.iconDataUrl ?? ''}
              alt=""
              draggable={false}
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          </motion.div>
        </div>
      ) : (
        <button
          onClick={() => window.api.apps.pick(slot)}
          style={{ display: 'flex', color: 'rgba(255,255,255,0.25)' }}
          title="Add app"
        >
          <PlusIcon size={12} />
        </button>
      )}
    </div>
  )
}

export default function AppShortcuts(): JSX.Element {
  const pinnedApps = useStore((s) => s.pinnedApps)
  const [draggingSlot, setDraggingSlot] = useState<number | null>(null)
  const [targetSlot, setTargetSlot] = useState<number | null>(null)

  const bySlot = (slot: number): PinnedApp | null => pinnedApps.find((a) => a.slot === slot) ?? null

  // Press → release without moving launches the app; press → move → release
  // over another slot swaps the two.
  const handlePress = (e: React.PointerEvent, slot: number, item: PinnedApp): void => {
    if (e.button !== 0) return
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const startX = e.clientX
    const startY = e.clientY
    let moved = false

    const move = (ev: PointerEvent): void => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return
      if (!moved) {
        moved = true
        setDraggingSlot(slot)
      }
      const over = slotAt(ev.clientX, ev.clientY)
      setTargetSlot(over !== null && over !== slot ? over : null)
    }
    const up = (ev: PointerEvent): void => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      setDraggingSlot(null)
      setTargetSlot(null)
      if (ev.type === 'pointercancel') return
      if (!moved) {
        window.api.apps.launch(item.path)
        return
      }
      const over = slotAt(ev.clientX, ev.clientY)
      if (over !== null && over !== slot) window.api.apps.reorder(slot, over)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(4, 1fr)',
        gridAutoRows: 'auto',
        gap: 6,
        width: '100%',
        maxWidth: 170
      }}
    >
      <div style={{ gridColumn: '3 / span 2', gridRow: '1', ...placeholderStyle }} />
      <div style={{ gridColumn: '1 / span 2', gridRow: '2', ...placeholderStyle }} />

      {APP_CELLS.map(({ slot, gridColumn, gridRow }) => (
        <Slot
          key={slot}
          slot={slot}
          gridColumn={gridColumn}
          gridRow={gridRow}
          item={bySlot(slot)}
          dragging={draggingSlot === slot}
          hoverTarget={targetSlot === slot}
          onPress={handlePress}
        />
      ))}
    </div>
  )
}

const placeholderStyle: React.CSSProperties = {
  border: '1.5px dashed rgba(255,255,255,0.1)',
  borderRadius: 10
}
