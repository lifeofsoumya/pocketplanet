/// <reference types="vite/client" />

import type { AppSettings, NotchTab, PinnedApp, PlaybackState, ShelfItem } from '../../shared/types'

export {}

declare global {
  interface Window {
    api: {
      notch: {
        onForceOpen: (cb: (payload: { tab?: NotchTab }) => void) => () => void
        onForceClose: (cb: () => void) => () => void
        setPinned: (pinned: boolean) => Promise<void>
        collapse: () => Promise<void>
        setEditingFocus: (focused: boolean) => Promise<void>
      }
      media: {
        getState: () => Promise<PlaybackState>
        command: (cmd: 'toggle' | 'play' | 'pause' | 'next' | 'previous') => Promise<void>
        seek: (seconds: number) => Promise<void>
        setShuffle: (mode: number) => Promise<void>
        setRepeat: (mode: number) => Promise<void>
        onStateChanged: (cb: (state: PlaybackState) => void) => () => void
      }
      shelf: {
        getAll: () => Promise<ShelfItem[]>
        addFiles: (files: File[]) => Promise<ShelfItem[]>
        remove: (id: string) => Promise<void>
        open: (path: string) => Promise<void>
        startDrag: (path: string) => void
        onChanged: (cb: (items: ShelfItem[]) => void) => () => void
      }
      camera: {
        requestAccess: () => Promise<boolean>
        openSettings: () => Promise<void>
      }
      apps: {
        getAll: () => Promise<PinnedApp[]>
        add: (path: string, slot: number) => Promise<void>
        addFromFile: (file: File, slot: number) => Promise<void>
        remove: (id: string) => Promise<void>
        reorder: (fromSlot: number, toSlot: number) => Promise<void>
        pick: (slot: number) => Promise<void>
        launch: (path: string) => Promise<void>
        onChanged: (cb: (items: PinnedApp[]) => void) => () => void
      }
      notes: {
        get: () => Promise<string>
        set: (html: string) => Promise<void>
      }
      settings: {
        get: () => Promise<AppSettings>
        set: (patch: Partial<AppSettings>) => Promise<AppSettings>
        openWindow: () => Promise<void>
        onChanged: (cb: (settings: AppSettings) => void) => () => void
      }
    }
  }
}
