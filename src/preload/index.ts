import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IPC } from '../shared/ipc'
import { AppSettings, NotchTab, PinnedApp, PlaybackState, ShelfItem } from '../shared/types'

const api = {
  notch: {
    onForceOpen: (cb: (payload: { tab?: NotchTab }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, payload: { tab?: NotchTab }): void => cb(payload)
      ipcRenderer.on(IPC.notchForceOpen, listener)
      return () => ipcRenderer.removeListener(IPC.notchForceOpen, listener)
    },
    onForceClose: (cb: () => void) => {
      const listener = (): void => cb()
      ipcRenderer.on(IPC.notchForceClose, listener)
      return () => ipcRenderer.removeListener(IPC.notchForceClose, listener)
    },
    setPinned: (pinned: boolean) => ipcRenderer.invoke(IPC.notchSetPinned, pinned),
    collapse: () => ipcRenderer.invoke(IPC.notchCollapse),
    setEditingFocus: (focused: boolean) => ipcRenderer.invoke(IPC.notchSetEditingFocus, focused)
  },
  media: {
    getState: (): Promise<PlaybackState> => ipcRenderer.invoke(IPC.mediaGetState),
    command: (cmd: 'toggle' | 'play' | 'pause' | 'next' | 'previous') =>
      ipcRenderer.invoke(IPC.mediaCommand, cmd),
    seek: (seconds: number) => ipcRenderer.invoke(IPC.mediaSeek, seconds),
    setShuffle: (mode: number) => ipcRenderer.invoke(IPC.mediaSetShuffle, mode),
    setRepeat: (mode: number) => ipcRenderer.invoke(IPC.mediaSetRepeat, mode),
    onStateChanged: (cb: (state: PlaybackState) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: PlaybackState): void => cb(state)
      ipcRenderer.on(IPC.mediaStateChanged, listener)
      return () => ipcRenderer.removeListener(IPC.mediaStateChanged, listener)
    }
  },
  shelf: {
    getAll: (): Promise<ShelfItem[]> => ipcRenderer.invoke(IPC.shelfGetAll),
    addFiles: (files: File[]) => {
      const paths = files.map((f) => webUtils.getPathForFile(f))
      return ipcRenderer.invoke(IPC.shelfAdd, paths)
    },
    remove: (id: string) => ipcRenderer.invoke(IPC.shelfRemove, id),
    open: (path: string) => ipcRenderer.invoke(IPC.shelfOpen, path),
    startDrag: (path: string) => ipcRenderer.send(IPC.shelfStartDrag, path),
    onChanged: (cb: (items: ShelfItem[]) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, items: ShelfItem[]): void => cb(items)
      ipcRenderer.on(IPC.shelfChanged, listener)
      return () => ipcRenderer.removeListener(IPC.shelfChanged, listener)
    }
  },
  camera: {
    requestAccess: (): Promise<boolean> => ipcRenderer.invoke(IPC.cameraRequestAccess),
    openSettings: () => ipcRenderer.invoke(IPC.cameraOpenSettings)
  },
  apps: {
    getAll: (): Promise<PinnedApp[]> => ipcRenderer.invoke(IPC.appsGetAll),
    add: (path: string, slot: number) => ipcRenderer.invoke(IPC.appsAdd, path, slot),
    addFromFile: (file: File, slot: number) => {
      const path = webUtils.getPathForFile(file)
      return ipcRenderer.invoke(IPC.appsAdd, path, slot)
    },
    remove: (id: string) => ipcRenderer.invoke(IPC.appsRemove, id),
    reorder: (fromSlot: number, toSlot: number) => ipcRenderer.invoke(IPC.appsReorder, fromSlot, toSlot),
    pick: (slot: number) => ipcRenderer.invoke(IPC.appsPick, slot),
    launch: (path: string) => ipcRenderer.invoke(IPC.appsLaunch, path),
    onChanged: (cb: (items: PinnedApp[]) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, items: PinnedApp[]): void => cb(items)
      ipcRenderer.on(IPC.appsChanged, listener)
      return () => ipcRenderer.removeListener(IPC.appsChanged, listener)
    }
  },
  notes: {
    get: (): Promise<string> => ipcRenderer.invoke(IPC.notesGet),
    set: (html: string) => ipcRenderer.invoke(IPC.notesSet, html)
  },
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.settingsGet),
    set: (patch: Partial<AppSettings>): Promise<AppSettings> => ipcRenderer.invoke(IPC.settingsSet, patch),
    openWindow: () => ipcRenderer.invoke(IPC.settingsOpenWindow),
    onChanged: (cb: (settings: AppSettings) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, settings: AppSettings): void => cb(settings)
      ipcRenderer.on(IPC.settingsChanged, listener)
      return () => ipcRenderer.removeListener(IPC.settingsChanged, listener)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)

export type PocketPlanetApi = typeof api
