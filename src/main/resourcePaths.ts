import { app } from 'electron'
import { join } from 'path'

export function getMediaAdapterPaths(): { script: string; framework: string } {
  if (app.isPackaged) {
    const base = join(process.resourcesPath, 'mediaremote-adapter')
    return {
      script: join(base, 'mediaremote-adapter.pl'),
      framework: join(base, 'MediaRemoteAdapter.framework')
    }
  }
  // In dev, app.getAppPath() resolves to the `electron/` project root.
  // The adapter lives one level up, at the repo root.
  const base = join(app.getAppPath(), '..', 'mediaremote-adapter')
  return {
    script: join(base, 'mediaremote-adapter.pl'),
    framework: join(base, 'MediaRemoteAdapter.framework')
  }
}

export function getTrayIconPath(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'tray', 'iconTemplate.png')
  }
  // In dev, app.getAppPath() resolves to the `electron/` project root.
  return join(app.getAppPath(), 'resources', 'tray', 'iconTemplate.png')
}
