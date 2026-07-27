import {
  app,
  BrowserWindow,
  ipcMain,
  powerMonitor,
  session,
  shell,
  systemPreferences,
  globalShortcut
} from 'electron'
import {
  createNotchWindow,
  getNotchWindow,
  reassertNotchPresence,
  setNotchMouseIgnore,
  setNotchWindowHidden,
  setNotchFocusable
} from './notchWindow'
import { startHoverPolling, HoverController } from './hover'
import { createTray, ensureTray } from './tray'
import { mediaService } from './mediaService'
import { shelfService } from './shelfService'
import { appLauncherService } from './appLauncherService'
import { notesService } from './notesService'
import { settingsService } from './settingsService'
import { openSettingsWindow } from './settingsWindow'
import { setSmoothOpen } from './wakeLock'
import { join } from 'path'
import { is } from './env'
import { IPC } from '../shared/ipc'
import { AppSettings } from '../shared/types'

// A dev build and an installed build are two different apps that happen to
// share a name, and the name is what decides both the userData directory and
// the single-instance lock. So `npm run dev` while the installed PocketPlanet
// is running used to be a fight over one lock: one of the two loses and exits
// without a word, which from the outside is the menu bar icon and the notch
// simply disappearing. Giving dev its own identity lets both run side by side.
// (Dev then keeps its own notes/settings/pinned apps, which is also what you
// want — experiments in dev can't clobber the real ones.)
//
// Has to happen before requestSingleInstanceLock(), since that's what the lock
// is keyed on.
if (is.dev) {
  app.setName('PocketPlanet Dev')
  app.setPath('userData', join(app.getPath('appData'), 'pocketplanet-dev'))
}

// Only one PocketPlanet may ever run at once — without this, a dev restart
// that leaves the previous Electron process orphaned (common with
// electron-vite, since it spawns the GUI process detached so HMR can
// restart the main process without killing the terminal) stacks a second,
// overlapping notch window on top of the first.
if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

app.dock?.hide()

let isOpen = false
let pinned = false
let notchHidden = false
let autoCloseTimer: NodeJS.Timeout | null = null
let hoverController: HoverController | null = null

function sendToRenderer(channel: string, ...args: unknown[]): void {
  getNotchWindow()?.webContents.send(channel, ...args)
}

// Settings changes need to reach both the notch panel (tab visibility) and
// the settings window itself (so a second settings window, or a future
// multi-window edge case, stays in sync) — unlike everything else, which
// only ever has the notch panel as a listener.
function broadcast(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, ...args)
  }
}

function clearAutoCloseTimer(): void {
  if (autoCloseTimer) {
    clearTimeout(autoCloseTimer)
    autoCloseTimer = null
  }
}

function openNotch(): void {
  if (notchHidden) return
  clearAutoCloseTimer()
  if (isOpen) return
  isOpen = true
  sendToRenderer(IPC.notchForceOpen, {})
}

function closeNotch(): void {
  clearAutoCloseTimer()
  pinned = false
  if (!isOpen) return
  isOpen = false
  sendToRenderer(IPC.notchForceClose)
}

function toggleNotch(): void {
  if (notchHidden) return
  setNotchMouseIgnore(isOpen)
  if (isOpen) closeNotch()
  else openNotch()
}

// The tray icon always stays put — this only hides the notch window/pill
// itself, so the user can always get back in via the tray menu.
function applyNotchHidden(hidden: boolean): void {
  notchHidden = hidden
  if (hidden) {
    closeNotch()
    setNotchWindowHidden(true)
  } else {
    setNotchWindowHidden(false)
  }
  setNotchMouseIgnore(true)
}

// A second launch attempt (e.g. `npm run dev` re-run without the first one
// having fully quit) hits this instead of creating a new window. Opening the
// app again from Finder is also the obvious thing to try when the panel seems
// to have vanished, so treat it as a request to put everything back: the
// window's level, its Space membership, and its visibility.
app.on('second-instance', () => {
  reassertNotchPresence()
  ensureTray()
  if (notchHidden) return
  setNotchMouseIgnore(false)
  openNotch()
})

function registerIpcHandlers(): void {
  ipcMain.handle(IPC.mediaGetState, () => mediaService.getState())
  ipcMain.handle(IPC.mediaCommand, (_e, cmd: 'toggle' | 'play' | 'pause' | 'next' | 'previous') => {
    switch (cmd) {
      case 'toggle':
        return mediaService.togglePlayPause()
      case 'play':
        return mediaService.play()
      case 'pause':
        return mediaService.pause()
      case 'next':
        return mediaService.nextTrack()
      case 'previous':
        return mediaService.previousTrack()
    }
  })
  ipcMain.handle(IPC.mediaSeek, (_e, seconds: number) => mediaService.seek(seconds))
  ipcMain.handle(IPC.mediaSetShuffle, (_e, mode: number) => mediaService.setShuffle(mode))
  ipcMain.handle(IPC.mediaSetRepeat, (_e, mode: number) => mediaService.setRepeat(mode))

  ipcMain.handle(IPC.shelfGetAll, () => shelfService.getAll())
  ipcMain.handle(IPC.shelfAdd, (_e, paths: string[]) => shelfService.addPaths(paths))
  ipcMain.handle(IPC.shelfRemove, (_e, id: string) => shelfService.remove(id))
  ipcMain.handle(IPC.shelfOpen, (_e, path: string) => shell.openPath(path))
  ipcMain.on(IPC.shelfStartDrag, (event, path: string) => {
    const icon = shelfService.findIcon(path)
    event.sender.startDrag({ file: path, icon: icon.isEmpty() ? undefined : icon } as never)
  })

  ipcMain.handle(IPC.appsGetAll, () => appLauncherService.getAll())
  ipcMain.handle(IPC.appsAdd, (_e, path: string, slot: number) => appLauncherService.addToSlot(path, slot))
  ipcMain.handle(IPC.appsRemove, (_e, id: string) => appLauncherService.remove(id))
  ipcMain.handle(IPC.appsReorder, (_e, fromSlot: number, toSlot: number) =>
    appLauncherService.reorder(fromSlot, toSlot)
  )
  ipcMain.handle(IPC.appsPick, (_e, slot: number) => appLauncherService.pickAndAdd(slot))
  ipcMain.handle(IPC.appsLaunch, (_e, path: string) => appLauncherService.launch(path))

  ipcMain.handle(IPC.notesGet, () => notesService.get())
  ipcMain.handle(IPC.notesSet, (_e, html: string) => notesService.set(html))

  ipcMain.handle(IPC.settingsGet, () => settingsService.get())
  ipcMain.handle(IPC.settingsSet, (_e, patch: Partial<AppSettings>) => settingsService.update(patch))
  ipcMain.handle(IPC.settingsOpenWindow, () => openSettingsWindow())

  ipcMain.handle(IPC.cameraRequestAccess, async () => {
    if (process.platform !== 'darwin') return true
    const status = systemPreferences.getMediaAccessStatus('camera')
    if (status === 'granted') return true
    return systemPreferences.askForMediaAccess('camera')
  })
  ipcMain.handle(IPC.cameraOpenSettings, () => {
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Camera')
  })

  // Shelf needs the panel to stay open AND fully interactive while the user
  // goes and drags a file in from Finder — the normal hover-out behavior
  // would both auto-close the panel and click-through the window long
  // before they drag anything back to it. The renderer pins/unpins as it
  // enters/leaves the Shelf tab; the explicit collapse button always wins.
  ipcMain.handle(IPC.notchSetPinned, (_e, value: boolean) => {
    const wasPinned = pinned
    pinned = value
    if (pinned) {
      clearAutoCloseTimer()
      setNotchMouseIgnore(false)
    } else if (wasPinned && !hoverController?.isHovering()) {
      // Just left pinned mode; if the cursor isn't currently over the
      // panel, hover polling won't fire a fresh "leave" transition to
      // restore click-through on its own (it already fired one while we
      // were ignoring it), so do it here instead.
      setNotchMouseIgnore(true)
      if (isOpen) {
        autoCloseTimer = setTimeout(() => closeNotch(), 260)
      }
    }
  })
  ipcMain.handle(IPC.notchCollapse, () => {
    setNotchMouseIgnore(true)
    closeNotch()
  })
  ipcMain.handle(IPC.notchSetEditingFocus, (_e, focused: boolean) => {
    setNotchFocusable(focused)
  })
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media')
  })

  const notch = createNotchWindow()
  registerIpcHandlers()

  // A reload — crash recovery, or the dev server restarting — drops the
  // renderer back to its initial closed state. Main's idea of open/closed has
  // to follow it down, or the two desync and hover stops opening the panel
  // (main already thinks it's open, so it never sends another force-open).
  notch.webContents.on('did-finish-load', () => {
    clearAutoCloseTimer()
    isOpen = false
    pinned = false
    setNotchMouseIgnore(true)
    // If the cursor happens to be sitting on the panel as this fires, hover
    // polling has already spent its "enter" transition and won't fire another
    // one until the cursor leaves and comes back.
    if (!notchHidden && hoverController?.isHovering()) {
      setNotchMouseIgnore(false)
      openNotch()
    }
  })

  mediaService.on('state', (state) => sendToRenderer(IPC.mediaStateChanged, state))
  mediaService.start()

  shelfService.on('changed', (items) => sendToRenderer(IPC.shelfChanged, items))

  appLauncherService.on('changed', (items) => sendToRenderer(IPC.appsChanged, items))
  appLauncherService.load()

  settingsService.on('changed', (settings) => {
    broadcast(IPC.settingsChanged, settings)
    setSmoothOpen(settings.smoothOpen)
  })
  settingsService.load().then(() => setSmoothOpen(settingsService.get().smoothOpen))

  createTray({
    onToggle: toggleNotch,
    onQuit: () => app.quit(),
    isNotchHidden: () => notchHidden,
    onToggleHidden: applyNotchHidden
  })

  // Every transition that can quietly demote the panel out of view (see
  // reassertNotchPresence). Sleep/wake and lock/unlock are the ones that
  // actually strand it for hours at a time.
  powerMonitor.on('resume', reassertNotchPresence)
  powerMonitor.on('unlock-screen', reassertNotchPresence)
  powerMonitor.on('user-did-become-active', reassertNotchPresence)

  // ...and a heartbeat for the ones macOS never announces, so worst case the
  // panel is back within a few seconds rather than whenever something else
  // happens to jog it loose. Both calls are no-ops when nothing is wrong.
  setInterval(() => {
    reassertNotchPresence()
    ensureTray()
  }, 15_000)

  if (!globalShortcut.register('Control+Option+N', toggleNotch)) {
    console.warn('[shortcut] Control+Option+N is already taken by another app')
  }

  hoverController = startHoverPolling({
    isOpen: () => isOpen,
    isLive: () => {
      const s = mediaService.getState()
      return Boolean(s.title) && s.playing
    },
    onEnter: () => {
      if (notchHidden) return
      clearAutoCloseTimer()
      setNotchMouseIgnore(false)
      openNotch()
    },
    onLeave: () => {
      if (notchHidden) return
      if (pinned) {
        // Stay fully interactive so a file dragged in from Finder can still
        // be dropped once it makes its way back to the panel.
        return
      }
      if (isOpen) {
        // Keep the window mouse-interactive through the whole close grace
        // period, and only drop click-through once it has ACTUALLY closed.
        // Flipping to click-through while the panel is still visually open
        // (the old behavior) meant a click during those 260ms — or on the
        // transparent margins the enlarged hover region now covers — could
        // pass through to the app behind the notch and pause its video.
        autoCloseTimer = setTimeout(() => {
          closeNotch()
          setNotchMouseIgnore(true)
        }, 260)
      } else {
        setNotchMouseIgnore(true)
      }
    }
  })
})

app.on('window-all-closed', () => {
  // Intentionally do nothing — this is a menu-bar/accessory app, it should
  // keep running even with no visible windows.
})

app.on('before-quit', () => {
  mediaService.stop()
  globalShortcut.unregisterAll()
})
