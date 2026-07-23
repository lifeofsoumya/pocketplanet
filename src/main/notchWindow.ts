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

  // `.mainMenu + 3` sits well above normal app windows without going to the
  // extreme 'screen-saver' level this used to be set to. 'screen-saver'
  // sits above the OS's native drag-ghost/drop-target rendering, which is why a
  // file dragged in from Finder would visually disappear behind the shelf
  // drawer and never register as dropped — it's also a level Electron's own
  // issue tracker flags as unreliable for mouse/drag event delivery on macOS.
  win.setAlwaysOnTop(true, 'main-menu', 3)
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setIgnoreMouseEvents(true, { forward: true })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  win.once('ready-to-show', () => {
    win.showInactive()
  })

  const reposition = (): void => {
    const b = computeBounds()
    win.setBounds(b)
  }

  screen.on('display-metrics-changed', reposition)
  screen.on('display-added', reposition)
  screen.on('display-removed', reposition)

  notchWindow = win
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
  if (!notchWindow) return
  if (hidden) {
    notchWindow.hide()
  } else if (!notchWindow.isVisible()) {
    notchWindow.showInactive()
  }
}

export function getWindowBounds(): { x: number; y: number; width: number; height: number } {
  return notchWindow?.getBounds() ?? { x: 0, y: 0, width: 0, height: 0 }
}
