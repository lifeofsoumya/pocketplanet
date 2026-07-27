import { useEffect, useState } from 'react'
import { AppSettings, DEFAULT_SETTINGS } from '../../shared/types'

function Toggle({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }): JSX.Element {
  return (
    <button
      onClick={() => onChange(!checked)}
      style={{
        width: 34,
        height: 20,
        borderRadius: 10,
        background: checked ? '#32d74b' : 'rgba(120,120,128,0.32)',
        position: 'relative',
        flexShrink: 0,
        transition: 'background 0.15s'
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: 2,
          left: checked ? 16 : 2,
          width: 16,
          height: 16,
          borderRadius: '50%',
          background: '#fff',
          boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
          transition: 'left 0.15s'
        }}
      />
    </button>
  )
}

function Row({
  label,
  checked,
  onChange
}: {
  label: string
  checked: boolean
  onChange: (value: boolean) => void
}): JSX.Element {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 12px' }}>
      <span style={{ fontSize: 13 }}>{label}</span>
      <Toggle checked={checked} onChange={onChange} />
    </div>
  )
}

function Divider(): JSX.Element {
  return <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', marginLeft: 12 }} />
}

function SectionLabel({ children }: { children: string }): JSX.Element {
  return (
    <div
      style={{
        fontSize: 11,
        fontWeight: 600,
        color: 'rgba(255,255,255,0.4)',
        textTransform: 'uppercase',
        letterSpacing: 0.4,
        padding: '0 4px',
        marginBottom: 6
      }}
    >
      {children}
    </div>
  )
}

export default function SettingsApp(): JSX.Element {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)

  useEffect(() => {
    window.api.settings.get().then(setSettings)
    return window.api.settings.onChanged(setSettings)
  }, [])

  const update = (patch: Partial<AppSettings>): void => {
    setSettings((s) => ({ ...s, ...patch }))
    window.api.settings.set(patch)
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* Reserved strip so the window stays draggable by its top edge, same
          as any titleBarStyle:'hiddenInset' native mac window. */}
      <div style={{ WebkitAppRegion: 'drag', height: 30 } as React.CSSProperties} />
      <div style={{ textAlign: 'center', fontSize: 13, fontWeight: 600, marginTop: -6, marginBottom: 14 }}>
        Settings
      </div>

      <div style={{ padding: '0 16px', flex: 1, overflowY: 'auto' }}>
        <SectionLabel>Tabs</SectionLabel>
        <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 10, marginBottom: 18 }}>
          <Row label="Shelf" checked={settings.showShelfTab} onChange={(v) => update({ showShelfTab: v })} />
          <Divider />
          <Row label="Notes" checked={settings.showNotesTab} onChange={(v) => update({ showNotesTab: v })} />
          <Divider />
          <Row
            label="Mirror (Camera)"
            checked={settings.showMirrorTab}
            onChange={(v) => update({ showMirrorTab: v })}
          />
        </div>

        <SectionLabel>Music Tab</SectionLabel>
        <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 10, marginBottom: 18 }}>
          <Row
            label="Show app shortcuts"
            checked={settings.showAppShortcuts}
            onChange={(v) => update({ showAppShortcuts: v })}
          />
        </div>

        <SectionLabel>Performance</SectionLabel>
        <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 10 }}>
          <Row label="Smooth open" checked={settings.smoothOpen} onChange={(v) => update({ smoothOpen: v })} />
        </div>
        <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', padding: '6px 4px 0' }}>
          Keeps the notch responsive on the very first hover after the Mac has
          sat idle a while, at the cost of a small, constant amount of CPU.
          Turn off to let macOS nap the app between uses.
        </div>
      </div>
    </div>
  )
}
