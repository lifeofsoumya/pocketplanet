import { BrowserWindow, screen } from 'electron'
import { join } from 'path'
import { is } from './env'
import { WINDOW_SIZE } from '../shared/layout'

// The OS-level window is always kept at the maximum ("open") size and
// pinned to the top-center of the display. We never resize/move the real
// window during interaction — only the content inside it animates (via
// framer-motion, GPU-composited). Keeping the native window fixed and
// animating the content inside it is why it feels smooth: no window-server
// resize calls on every frame.
let notchWindow: BrowserWindow | null = null

// Whether the panel is *meant* to be on screen. Only the tray's "Hide Notch"
// toggle clears it — everything below treats a window that's off screen for
// any other reason as something to fix, not something that was asked for.
let shouldBeVisible = true
let readyToShow = false

function targetDisplay(): Electron.Display {
  return screen.getPrimaryDisplay()
}

function computeBounds(): { x: number; y: number; width: number; height: number } {
  const display = targetDisplay()
  const { x, y, width } = display.bounds
  return {
    x: Math.round(x + width / 2 - WINDOW_SIZE.width / 2),
    y,
    width: WINDOW_SIZE.width,
    height: WINDOW_SIZE.height
  }
}

// macOS drops a non-activating panel out of the picture across a surprising
// number of transitions: waking from sleep, unlocking the screen, an app
// entering or leaving a fullscreen Space, a trip through Mission Control
// (which `hiddenInMissionControl` makes us an explicit participant in). The
// window is still alive and Electron still reports it as visible — it has
// just lost its window level, or its membership in "every Space", so it's
// ordered behind everything or parked on a Space you aren't looking at. From
// the outside that's indistinguishable from the app having quit, and since
// nothing re-applies those attributes it stays that way until some unrelated
// event happens to reset them — which is why it appears to come back on its
// own hours later.
//
// Re-applying them is idempotent and costs nothing when nothing is wrong, so
// the panel just re-asserts itself: on every transition macOS bothers to tell
// us about, and on a slow heartbeat for the ones it doesn't.
export function reassertNotchPresence(): void {
  const win = notchWindow
  if (!win || win.isDestroyed()) return

  win.setAlwaysOnTop(true, 'main-menu', 3)
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

  const bounds = computeBounds()
  const current = win.getBounds()
  if (
    current.x !== bounds.x ||
    current.y !== bounds.y ||
    current.width !== bounds.width ||
    current.height !== bounds.height
  ) {
    win.setBounds(bounds)
  }

  if (shouldBeVisible && readyToShow && !win.isVisible()) {
    win.showInactive()
  }
}

// A renderer that dies takes the panel's contents with it but leaves the
// window itself sitting there — and the window is transparent, so what you
// actually see is nothing at all. Reloading is the only way back. The cooldown
// is so a renderer that crashes during startup can't turn this into a spin.
const RELOAD_COOLDOWN_MS = 10_000
let lastReloadAt = 0

function reloadRenderer(reason: string): void {
  const win = notchWindow
  if (!win || win.isDestroyed()) return
  const now = Date.now()
  if (now - lastReloadAt < RELOAD_COOLDOWN_MS) return
  lastReloadAt = now
  console.error('[notch] reloading renderer:', reason)
  win.webContents.reload()
}

export function createNotchWindow(): BrowserWindow {
  const bounds = computeBounds()

  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    focusable: false,
    roundedCorners: false,
    hiddenInMissionControl: true,
    type: process.platform === 'darwin' ? 'panel' : undefined,
    // The window never becomes key (focusable: false), so without this a
    // panel that isn't already frontmost swallows its first mouse-down
    // instead of delivering it — the classic macOS "click-through wakes the
    // window but eats the click" trap for non-activating panels.
    acceptFirstMouse: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })

  // Published before anything below can fire, since the handlers and the
  // heartbeat all reach the window back through this.
  notchWindow = win

  // `.mainMenu + 3` sits well above normal app windows without going to the
  // extreme 'screen-saver' level this used to be set to. 'screen-saver'
  // sits above the OS's native drag-ghost/drop-target rendering, which is why a
  // file dragged in from Finder would visually disappear behind the shelf
  // drawer and never register as dropped — it's also a level Electron's own
  // issue tracker flags as unreliable for mouse/drag event delivery on macOS.
  // (reassertNotchPresence re-applies this and the line under it; they live
  // here too so the very first paint doesn't have to wait for a heartbeat.)
  win.setAlwaysOnTop(true, 'main-menu', 3)
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setIgnoreMouseEvents(true, { forward: true })

  const load = (): void => {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      win.loadURL(process.env['ELECTRON_RENDERER_URL'])
    } else {
      win.loadFile(join(__dirname, '../renderer/index.html'))
    }
  }
  load()

  win.once('ready-to-show', () => {
    readyToShow = true
    win.showInactive()
  })

  // Same reasoning as reloadRenderer: anything that leaves this window without
  // a live document leaves the user staring at an empty notch with no way to
  // get the app back.
  win.webContents.on('render-process-gone', (_event, details) => {
    reloadRenderer(`render process gone (${details.reason})`)
  })
  win.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    // -3 is ERR_ABORTED, which is what a superseded navigation reports — not
    // a failure worth reacting to.
    if (!isMainFrame || code === -3) return
    console.error('[notch] load failed:', code, description)
    setTimeout(load, 1000)
  })
  win.webContents.on('unresponsive', () => {
    console.warn('[notch] renderer unresponsive')
  })

  screen.on('display-metrics-changed', reassertNotchPresence)
  screen.on('display-added', reassertNotchPresence)
  screen.on('display-removed', reassertNotchPresence)

  return win
}

export function getNotchWindow(): BrowserWindow | null {
  return notchWindow
}

export function setNotchMouseIgnore(ignore: boolean): void {
  if (!notchWindow) return
  notchWindow.setIgnoreMouseEvents(ignore, { forward: true })
}

// The panel is focusable: false so it never steals keyboard focus from
// whatever app you're actually typing in while just glancing at/clicking the
// notch. But that means it can never receive keystrokes at all, which breaks the one
// place that genuinely needs them: the Notes editor. `type: 'panel'` already
// applies macOS's nonactivating-panel style mask, so a panel *can* become key
// (accept keyboard input) without activating the owning app or stealing
// foreground focus — so we flip focusable on only while the note editor is
// actually focused, and back off the instant it isn't.
export function setNotchFocusable(focusable: boolean): void {
  if (!notchWindow) return
  notchWindow.setFocusable(focusable)
  if (focusable) {
    notchWindow.focus()
  } else {
    notchWindow.blur()
  }
}

export function setNotchWindowHidden(hidden: boolean): void {
  shouldBeVisible = !hidden
  if (!notchWindow) return
  if (hidden) {
    notchWindow.hide()
  } else {
    // Coming back from a deliberate hide is also the one moment we know for
    // certain the window needs its level and Space membership re-applied.
    reassertNotchPresence()
    if (!notchWindow.isVisible()) notchWindow.showInactive()
  }
}

export function getWindowBounds(): { x: number; y: number; width: number; height: number } {
  return notchWindow?.getBounds() ?? { x: 0, y: 0, width: 0, height: 0 }
}
