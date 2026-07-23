import { Tray, Menu, nativeImage, app } from 'electron'
import { getTrayIconPath } from './resourcePaths'

let tray: Tray | null = null

export function createTray(opts: {
  onToggle: () => void
  onQuit: () => void
  notchHidden: boolean
  onToggleHidden: (hidden: boolean) => void
}): Tray {
  const icon = nativeImage.createFromPath(getTrayIconPath())
  icon.setTemplateImage(true)

  tray = new Tray(icon)
  tray.setToolTip('PocketPlanet')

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
      checked: opts.notchHidden,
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

  tray.setContextMenu(menu)
  return tray
}
