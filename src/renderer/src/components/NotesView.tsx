import { useEffect, useRef } from 'react'

const SAVE_DEBOUNCE_MS = 500

const FORMAT_BUTTONS = [
  { command: 'bold', label: 'B', style: { fontWeight: 700 } },
  { command: 'italic', label: 'I', style: { fontStyle: 'italic' } },
  { command: 'underline', label: 'U', style: { textDecoration: 'underline' } }
] as const

export default function NotesView(): JSX.Element {
  const editorRef = useRef<HTMLDivElement>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isEditingRef = useRef(false)

  // Uncontrolled on purpose: contentEditable fights React's virtual DOM if
  // its innerHTML is driven by state on every keystroke (the caret jumps to
  // the start on re-render). Load once imperatively, then just read the DOM
  // back out when persisting.
  useEffect(() => {
    window.api.notes.get().then((html) => {
      if (editorRef.current) editorRef.current.innerHTML = html
    })
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      // Only clears the window's editing-focus state if it was actually set
      // — an unconditional call here fires a real native setFocusable/blur
      // on every mount too (StrictMode double-invokes effects in dev, so the
      // cleanup runs once immediately even though the editor was never
      // focused), which is what was causing the visible flash on opening
      // the tab.
      if (isEditingRef.current) {
        isEditingRef.current = false
        window.api.notch.setEditingFocus(false)
      }
    }
  }, [])

  const scheduleSave = (): void => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      if (editorRef.current) window.api.notes.set(editorRef.current.innerHTML)
    }, SAVE_DEBOUNCE_MS)
  }

  const applyFormat = (command: (typeof FORMAT_BUTTONS)[number]['command']): void => {
    document.execCommand(command)
    scheduleSave()
  }

  return (
    <div style={{ height: '100%', padding: '10px 16px 12px', position: 'relative' }}>
      <div
        ref={editorRef}
        className="note-editor"
        contentEditable
        suppressContentEditableWarning
        onInput={scheduleSave}
        // The panel only accepts keystrokes once it's allowed to become key.
        // WebKit may not fire `focus` for a click in a window that isn't key
        // yet, so ask on mousedown too rather than waiting for focus.
        onMouseDown={() => {
          if (isEditingRef.current) return
          isEditingRef.current = true
          window.api.notch.setEditingFocus(true)
        }}
        onFocus={() => {
          if (isEditingRef.current) return
          isEditingRef.current = true
          window.api.notch.setEditingFocus(true)
        }}
        onBlur={() => {
          isEditingRef.current = false
          window.api.notch.setEditingFocus(false)
        }}
        data-placeholder="Write something…"
        style={{
          height: '100%',
          outline: 'none',
          padding: '8px 10px',
          borderRadius: 10,
          background: 'rgba(255,255,255,0.05)',
          fontSize: 13,
          lineHeight: 1.5,
          color: 'rgba(255,255,255,0.9)',
          overflowY: 'auto',
          // WebKit lays the editor out a hair wider than Chromium did, which
          // surfaced a stray horizontal scrollbar; text wraps instead.
          overflowX: 'hidden',
          overflowWrap: 'anywhere'
        }}
      />
      <div style={{ position: 'absolute', bottom: 18, right: 22, display: 'flex', gap: 5 }}>
        {FORMAT_BUTTONS.map(({ command, label, style }) => (
          <button
            key={command}
            // Buttons would otherwise steal focus from the editor on
            // mousedown, collapsing the text selection before the click's
            // execCommand ever runs — this keeps the selection intact.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormat(command)}
            title={command}
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              background: 'rgba(30,30,30,0.85)',
              boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
              color: 'rgba(255,255,255,0.85)',
              fontSize: 11,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              ...style
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
