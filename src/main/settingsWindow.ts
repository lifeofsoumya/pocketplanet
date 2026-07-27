import { BrowserWindow } from 'electron'
import { join } from 'path'
import { is } from './env'

// Unlike the notch panel, this is a completely ordinary window — focusable,
// activates the app, appears in Cmd+Tab. There's no reason to fight macOS
// here the way the panel has to; a preferences window is expected to behave
// like every other Mac window.
let settingsWindow: BrowserWindow | null = null

export function openSettingsWindow(): void {
  if (settingsWindow) {
    settingsWindow.show()
    settingsWindow.focus()
    return
  }

  const win = new BrowserWindow({
    width: 360,
    height: 420,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    center: true,
    show: false,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#1c1c1e',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#settings`)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'settings' })
  }

  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    settingsWindow = null
  })

  settingsWindow = win
}
