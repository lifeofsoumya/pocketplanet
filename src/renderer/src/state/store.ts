import { create } from 'zustand'
import {
  AppSettings,
  DEFAULT_SETTINGS,
  EMPTY_PLAYBACK_STATE,
  NotchTab,
  PinnedApp,
  PlaybackState,
  ShelfItem
} from '../../../shared/types'

interface Store {
  isOpen: boolean
  activeTab: NotchTab
  playback: PlaybackState
  shelfItems: ShelfItem[]
  pinnedApps: PinnedApp[]
  settings: AppSettings
  setOpen: (open: boolean) => void
  setTab: (tab: NotchTab) => void
  setPlayback: (state: PlaybackState) => void
  setShelfItems: (items: ShelfItem[]) => void
  setPinnedApps: (items: PinnedApp[]) => void
  setSettings: (settings: AppSettings) => void
}

export const useStore = create<Store>((set) => ({
  isOpen: false,
  activeTab: 'music',
  playback: EMPTY_PLAYBACK_STATE,
  shelfItems: [],
  pinnedApps: [],
  settings: DEFAULT_SETTINGS,
  setOpen: (open) => set({ isOpen: open }),
  setTab: (tab) => set({ activeTab: tab }),
  setPlayback: (playback) => set({ playback }),
  setShelfItems: (shelfItems) => set({ shelfItems }),
  setPinnedApps: (pinnedApps) => set({ pinnedApps }),
  setSettings: (settings) => set({ settings })
}))
