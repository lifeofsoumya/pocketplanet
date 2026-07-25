import { Tray, Menu, nativeImage, app } from 'electron'
import { getTrayIconPath } from './resourcePaths'

export interface TrayOptions {
  onToggle: () => void
  onQuit: () => void
  // Read at build time rather than captured once, so a rebuilt menu reflects
  // the state the app is actually in instead of the state it launched in.
  isNotchHidden: () => boolean
  onToggleHidden: (hidden: boolean) => void
}

let tray: Tray | null = null
let options: TrayOptions | null = null

function buildTray(opts: TrayOptions): Tray {
  const iconPath = getTrayIconPath()
  const icon = nativeImage.createFromPath(iconPath)

  // A path that doesn't resolve gives you an empty image, and an empty image
  // gives you a zero-width status item: the app is running, the menu is there,
  // but there is nothing on the menu bar to aim at. That's indistinguishable
  // from the app never having launched, so fall back to a glyph that at least
  // keeps the menu reachable — and say so on stderr, since the usual cause is
  // a packaged build that didn't copy resources/tray.
  const missing = icon.isEmpty()
  if (missing) console.error('[tray] icon missing at', iconPath)
  else icon.setTemplateImage(true)

  const created = new Tray(icon)
  if (missing) created.setTitle('◗')
  created.setToolTip('PocketPlanet')

  const menu = Menu.buildFromTemplate([
    {
      label: 'Toggle Notch',
      accelerator: 'Control+Option+N',
      click: () => opts.onToggle()
    },
    { type: 'separator' },
    {
      label: 'Hide Notch',
      type: 'checkbox',
      checked: opts.isNotchHidden(),
      click: (item) => opts.onToggleHidden(item.checked)
    },
    {
      label: 'Launch at Login',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked })
      }
    },
    { type: 'separator' },
    {
      label: 'Quit PocketPlanet',
      accelerator: 'Command+Q',
      click: () => opts.onQuit()
    }
  ])

  created.setContextMenu(menu)
  tray = created
  return created
}

export function createTray(opts: TrayOptions): Tray {
  options = opts
  return buildTray(opts)
}

// The status item is the only way back to a hidden or misbehaving panel, so
// if it ever goes away the app has no interface left at all. Nothing here
// destroys it deliberately, which makes a destroyed tray a symptom rather
// than a state to respect — rebuild it.
export function ensureTray(): void {
  if (!options) return
  if (tray && !tray.isDestroyed()) return
  tray = null
  buildTray(options)
}
