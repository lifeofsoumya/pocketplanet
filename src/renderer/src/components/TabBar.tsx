import { useStore } from '../state/store'
import { NotchTab } from '../../../shared/types'
import { MusicIcon, ShelfIcon, NoteIcon, MirrorIcon, MinimizeIcon, SettingsIcon, TimerIcon } from './icons'
import { CalendarIcon } from './activityIcons'

// iconOnly tabs never show their label (it's still the tooltip): on the left
// a label would run under the camera, and the icon is clear enough on its own.
type TabDef = { id: NotchTab; label: string; icon: (props: { size?: number }) => JSX.Element; iconOnly?: boolean }

const MUSIC_TAB: TabDef = { id: 'music', label: 'Music', icon: MusicIcon }
const SHELF_TAB: TabDef = { id: 'shelf', label: 'Shelf', icon: ShelfIcon }
const CALENDAR_TAB: TabDef = { id: 'calendar', label: 'Calendar', icon: CalendarIcon, iconOnly: true }

// Past this many tabs the labels would run under the camera, so only the
// active tab keeps its label.
const MAX_LABELLED_TABS = 4

// Notes, Timer and Mirror live on the right, in that order — Music/Shelf stay
// the "things you interact with often" pair on the left.
const NOTES_TAB: TabDef = { id: 'notes', label: 'Notes', icon: NoteIcon }
const TIMER_TAB: TabDef = { id: 'timer', label: 'Timer', icon: TimerIcon, iconOnly: true }
const MIRROR_TAB: TabDef = { id: 'mirror', label: 'Mirror', icon: MirrorIcon, iconOnly: true }

export default function TabBar(): JSX.Element {
  const activeTab = useStore((s) => s.activeTab)
  const setTab = useStore((s) => s.setTab)
  const settings = useStore((s) => s.settings)

  const leftTabs = [
    MUSIC_TAB,
    ...(settings.showShelfTab ? [SHELF_TAB] : []),
    ...(settings.calendarEnabled ? [CALENDAR_TAB] : [])
  ]
  const rightTabs = [
    ...(settings.showNotesTab ? [NOTES_TAB] : []),
    ...(settings.showTimerTab ? [TIMER_TAB] : []),
    ...(settings.showMirrorTab ? [MIRROR_TAB] : [])
  ]

  const crowded = [...leftTabs, ...rightTabs].filter((t) => !t.iconOnly).length > MAX_LABELLED_TABS

  const renderTab = ({ id, label, icon: Icon, iconOnly }: TabDef): JSX.Element => {
    const active = activeTab === id
    const showLabel = !iconOnly && (active || !crowded)
    return (
      <button
        key={id}
        title={label}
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
        {showLabel && label}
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
