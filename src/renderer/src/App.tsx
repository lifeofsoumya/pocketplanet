import { useEffect } from 'react'
import { useStore } from './state/store'
import NotchShell from './components/NotchShell'
import { AppSettings, NotchTab } from '../../shared/types'

function isTabVisible(tab: NotchTab, settings: AppSettings): boolean {
  if (tab === 'shelf') return settings.showShelfTab
  if (tab === 'notes') return settings.showNotesTab
  if (tab === 'mirror') return settings.showMirrorTab
  return true // music is always shown
}

export default function App(): JSX.Element {
  const setPlayback = useStore((s) => s.setPlayback)
  const setShelfItems = useStore((s) => s.setShelfItems)
  const setPinnedApps = useStore((s) => s.setPinnedApps)
  const setSettings = useStore((s) => s.setSettings)
  const setOpen = useStore((s) => s.setOpen)
  const setTab = useStore((s) => s.setTab)
  const isOpen = useStore((s) => s.isOpen)
  const activeTab = useStore((s) => s.activeTab)
  const settings = useStore((s) => s.settings)

  // Shelf needs the panel pinned open — otherwise it collapses the moment
  // you look away to go drag a file in from Finder. Every other tab keeps
  // the normal hover-to-close behavior.
  useEffect(() => {
    window.api.notch.setPinned(isOpen && activeTab === 'shelf')
  }, [isOpen, activeTab])

  // If the tab you're on gets hidden from Settings while you're on it, fall
  // back to Music rather than leaving the panel stuck on a tab with no
  // button pointing at it anymore.
  useEffect(() => {
    if (!isTabVisible(activeTab, settings)) setTab('music')
  }, [activeTab, settings, setTab])

  useEffect(() => {
    window.api.media.getState().then(setPlayback)
    window.api.shelf.getAll().then(setShelfItems)
    window.api.apps.getAll().then(setPinnedApps)
    window.api.settings.get().then(setSettings)

    const offMedia = window.api.media.onStateChanged(setPlayback)
    const offShelf = window.api.shelf.onChanged(setShelfItems)
    const offApps = window.api.apps.onChanged(setPinnedApps)
    const offSettings = window.api.settings.onChanged(setSettings)
    const offForceOpen = window.api.notch.onForceOpen(({ tab }) => {
      if (tab) setTab(tab)
      setOpen(true)
    })
    const offForceClose = window.api.notch.onForceClose(() => setOpen(false))

    return () => {
      offMedia()
      offShelf()
      offApps()
      offSettings()
      offForceOpen()
      offForceClose()
    }
  }, [setPlayback, setShelfItems, setPinnedApps, setSettings, setOpen, setTab])

  return <NotchShell />
}
