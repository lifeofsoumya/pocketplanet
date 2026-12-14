import { useRef } from 'react'
import { useStore } from '../state/store'
import { useFileDrop } from '../hooks/useFileDrop'
import { DocumentIcon } from './icons'

export default function ShelfView(): JSX.Element {
  const items = useStore((s) => s.shelfItems)
  const zoneRef = useRef<HTMLDivElement>(null)
  const dragOver = useFileDrop(zoneRef, (paths) => window.api.shelf.addPaths(paths))

  return (
    <div
      ref={zoneRef}
      data-drop-zone="shelf"
      style={{
        height: '100%',
        padding: '4px 16px 16px',
        display: 'flex',
        flexDirection: 'column'
      }}
    >
      {items.length === 0 ? (
        <div
          style={{
            flex: 1,
            border: `1.5px dashed ${dragOver ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.15)'}`,
            borderRadius: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'rgba(255,255,255,0.35)',
            fontSize: 11,
            transition: 'border-color 0.15s'
          }}
        >
          Drop files here to shelve them
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexWrap: 'wrap',
            alignContent: 'flex-start',
            gap: 10,
            overflowY: 'auto',
            overflowX: 'hidden',
            border: dragOver ? '1.5px dashed rgba(255,255,255,0.5)' : '1.5px dashed transparent',
            borderRadius: 12
          }}
        >
          {items.map((item) => (
            <div
              key={item.id}
              draggable
              onDragStart={(e) => {
                // The Rust side starts a real OS drag session with the file;
                // without preventDefault() here, WebKit's own HTML5 drag
                // starts too and fights it, trapping the drag in the window
                // so it can never land on Finder.
                e.preventDefault()
                window.api.shelf.startDrag(item.path)
              }}
              onDoubleClick={() => window.api.shelf.open(item.path)}
              title={item.name}
              style={{
                width: 66,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 4,
                position: 'relative',
                cursor: 'grab'
              }}
            >
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  window.api.shelf.remove(item.id)
                }}
                style={{
                  position: 'absolute',
                  top: -4,
                  right: 6,
                  width: 16,
                  height: 16,
                  borderRadius: '50%',
                  background: 'rgba(0,0,0,0.6)',
                  fontSize: 10,
                  lineHeight: '16px',
                  color: 'rgba(255,255,255,0.8)'
                }}
              >
                ×
              </button>
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 10,
                  background: 'rgba(255,255,255,0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden'
                }}
              >
                {item.iconDataUrl ? (
                  <img src={item.iconDataUrl} alt="" style={{ width: 32, height: 32 }} />
                ) : (
                  <DocumentIcon size={22} />
                )}
              </div>
              <span
                style={{
                  fontSize: 9.5,
                  color: 'rgba(255,255,255,0.6)',
                  textAlign: 'center',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  width: '100%'
                }}
              >
                {item.name}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
