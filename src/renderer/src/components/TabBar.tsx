import { useStore } from '../state/store'
import { NotchTab } from '../../../shared/types'
import { MusicIcon, ShelfIcon, NoteIcon, MirrorIcon, MinimizeIcon, SettingsIcon } from './icons'

type TabDef = { id: NotchTab; label: string; icon: (props: { size?: number }) => JSX.Element }

const MUSIC_TAB: TabDef = { id: 'music', label: 'Music', icon: MusicIcon }
const SHELF_TAB: TabDef = { id: 'shelf', label: 'Shelf', icon: ShelfIcon }

// Notes and Mirror both live on the right, in that order — Music/Shelf stay
// the "things you interact with often" pair on the left.
const NOTES_TAB: TabDef = { id: 'notes', label: 'Notes', icon: NoteIcon }
const MIRROR_TAB: TabDef = { id: 'mirror', label: 'Mirror', icon: MirrorIcon }

export default function TabBar(): JSX.Element {
  const activeTab = useStore((s) => s.activeTab)
  const setTab = useStore((s) => s.setTab)
  const settings = useStore((s) => s.settings)

  const leftTabs = [MUSIC_TAB, ...(settings.showShelfTab ? [SHELF_TAB] : [])]
  const rightTabs = [
    ...(settings.showNotesTab ? [NOTES_TAB] : []),
    ...(settings.showMirrorTab ? [MIRROR_TAB] : [])
  ]

  const renderTab = ({ id, label, icon: Icon }: TabDef): JSX.Element => {
    const active = activeTab === id
    return (
      <button
        key={id}
        onClick={() => setTab(id)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '4px 9px',
          borderRadius: 8,
          fontSize: 11,
          color: active ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.45)',
          background: active ? 'rgba(255,255,255,0.1)' : 'transparent',
          transition: 'background 0.15s, color 0.15s'
        }}
      >
        <Icon size={12} />
        {label}
      </button>
    )
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        padding: '4px 10px 3px',
        flexShrink: 0
      }}
    >
      {leftTabs.map(renderTab)}

      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
        {rightTabs.map(renderTab)}

        {activeTab === 'shelf' && (
          <button
            onClick={() => window.api.notch.collapse()}
            title="Collapse"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 22,
              height: 22,
              borderRadius: '50%',
              color: 'rgba(255,255,255,0.5)',
              background: 'rgba(255,255,255,0.08)'
            }}
          >
            <MinimizeIcon />
          </button>
        )}

        <button
          onClick={() => window.api.settings.openWindow()}
          title="Settings"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 22,
            height: 22,
            borderRadius: '50%',
            color: 'rgba(255,255,255,0.5)'
          }}
        >
          <SettingsIcon />
        </button>
      </div>
    </div>
  )
}
