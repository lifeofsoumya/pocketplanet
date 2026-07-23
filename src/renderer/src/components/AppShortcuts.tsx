import { useState } from 'react'
import { motion } from 'framer-motion'
import { useStore } from '../state/store'
import { PlusIcon } from './icons'

const REORDER_MIME = 'application/x-pocketplanet-slot'

// Bento layout: row 1 is [app, app, placeholder(2-wide)], row 2 mirrors it
// as [placeholder(2-wide), app, app]. Only the 4 app cells are interactive.
const APP_CELLS = [
  { slot: 0, gridColumn: '1', gridRow: '1' },
  { slot: 1, gridColumn: '2', gridRow: '1' },
  { slot: 2, gridColumn: '3', gridRow: '2' },
  { slot: 3, gridColumn: '4', gridRow: '2' }
]

export default function AppShortcuts(): JSX.Element {
  const pinnedApps = useStore((s) => s.pinnedApps)
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null)
  const [draggingSlot, setDraggingSlot] = useState<number | null>(null)

  const bySlot = (slot: number): (typeof pinnedApps)[number] | null =>
    pinnedApps.find((a) => a.slot === slot) ?? null

  const handleDrop = async (e: React.DragEvent, slot: number): Promise<void> => {
    e.preventDefault()
    setDragOverSlot(null)

    const internalSlot = e.dataTransfer.getData(REORDER_MIME)
    if (internalSlot !== '') {
      const fromSlot = Number(internalSlot)
      if (fromSlot !== slot) await window.api.apps.reorder(fromSlot, slot)
      return
    }

    const file = e.dataTransfer.files[0]
    if (file) await window.api.apps.addFromFile(file, slot)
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

      {APP_CELLS.map(({ slot, gridColumn, gridRow }) => {
        const item = bySlot(slot)
        return (
          <div
            key={slot}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOverSlot(slot)
            }}
            onDragLeave={() => setDragOverSlot((s) => (s === slot ? null : s))}
            onDrop={(e) => handleDrop(e, slot)}
            style={{
              gridColumn,
              gridRow,
              aspectRatio: '1',
              border: item
                ? 'none'
                : `1.5px dashed ${dragOverSlot === slot ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.15)'}`,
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
              // draggable/onDragStart use native HTML5 DnD, which framer-motion's
              // own onDragStart/onDragEnd props would shadow with its pointer-
              // gesture system if set on the motion element itself — so the
              // native drag wiring lives on this plain div, and the motion.div
              // nested inside only handles the FLIP reposition animation.
              <div
                draggable
                onDragStart={(e) => {
                  setDraggingSlot(slot)
                  e.dataTransfer.setData(REORDER_MIME, String(slot))
                }}
                onDragEnd={() => setDraggingSlot(null)}
                onClick={() => window.api.apps.launch(item.path)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  window.api.apps.remove(item.id)
                }}
                title={`${item.name} (right-click to remove)`}
                style={{
                  width: '100%',
                  height: '100%',
                  cursor: 'pointer',
                  opacity: draggingSlot === slot ? 0.4 : 1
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
      })}
    </div>
  )
}

const placeholderStyle: React.CSSProperties = {
  border: '1.5px dashed rgba(255,255,255,0.1)',
  borderRadius: 10
}
