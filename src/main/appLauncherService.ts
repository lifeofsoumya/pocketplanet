import { app, dialog } from 'electron'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { readFile, writeFile, mkdir, unlink } from 'fs/promises'
import { basename, dirname, join } from 'path'
import { tmpdir } from 'os'
import { randomUUID } from 'crypto'
import { EventEmitter } from 'events'
import { PinnedApp } from '../shared/types'

const execFileAsync = promisify(execFile)

// app.getFileIcon() on macOS resolves icons by file-type association rather
// than reading the bundle's own icon resource, so it frequently returns a
// generic placeholder for .app bundles. Reading CFBundleIconFile out of the
// bundle's Info.plist and rasterizing the real .icns with `sips` (both stock
// macOS tools, no extra dependency) gets the actual icon; getFileIcon is only
// a fallback for bundles that only ship an asset-catalog icon (no .icns).
async function extractAppIconDataUrl(appPath: string): Promise<string | null> {
  try {
    const plistPath = join(appPath, 'Contents', 'Info.plist')
    const { stdout } = await execFileAsync('plutil', ['-convert', 'json', '-o', '-', plistPath])
    const info = JSON.parse(stdout)
    let iconFile: string | undefined = info.CFBundleIconFile
    if (!iconFile) return null
    if (!iconFile.endsWith('.icns')) iconFile += '.icns'

    const icnsPath = join(appPath, 'Contents', 'Resources', iconFile)
    const pngPath = join(tmpdir(), `pp-icon-${randomUUID()}.png`)
    try {
      await execFileAsync('sips', ['-s', 'format', 'png', icnsPath, '--out', pngPath])
      const buffer = await readFile(pngPath)
      return `data:image/png;base64,${buffer.toString('base64')}`
    } finally {
      await unlink(pngPath).catch(() => {})
    }
  } catch {
    return null
  }
}

export const SLOT_COUNT = 4

interface StoredEntry {
  id: string
  slot: number
  path: string
}

function storePath(): string {
  return join(app.getPath('userData'), 'pinned-apps.json')
}

export class AppLauncherService extends EventEmitter {
  private items: PinnedApp[] = []

  async load(): Promise<void> {
    try {
      const raw = await readFile(storePath(), 'utf8')
      const stored: StoredEntry[] = JSON.parse(raw)
      this.items = await Promise.all(stored.map((e) => this.toPinnedApp(e.id, e.slot, e.path)))
      this.emit('changed', this.items)
    } catch {
      this.items = []
    }
  }

  getAll(): PinnedApp[] {
    return this.items
  }

  async addToSlot(path: string, slot: number): Promise<void> {
    if (!path.endsWith('.app') || slot < 0 || slot >= SLOT_COUNT) return
    const item = await this.toPinnedApp(randomUUID(), slot, path)
    this.items = this.items.filter((i) => i.slot !== slot)
    this.items.push(item)
    await this.persist()
  }

  async remove(id: string): Promise<void> {
    this.items = this.items.filter((i) => i.id !== id)
    await this.persist()
  }

  async reorder(fromSlot: number, toSlot: number): Promise<void> {
    if (fromSlot === toSlot) return
    const from = this.items.find((i) => i.slot === fromSlot)
    if (!from) return
    const to = this.items.find((i) => i.slot === toSlot)
    from.slot = toSlot
    if (to) to.slot = fromSlot
    await this.persist()
  }

  async pickAndAdd(slot: number): Promise<void> {
    const result = await dialog.showOpenDialog({
      defaultPath: '/Applications',
      properties: ['openFile'],
      filters: [{ name: 'Applications', extensions: ['app'] }]
    })
    const path = result.filePaths[0]
    if (result.canceled || !path) return
    await this.addToSlot(path, slot)
  }

  launch(path: string): void {
    execFile('open', ['-a', path], (error) => {
      if (error) console.error('[appLauncher]', error.message)
    })
  }

  private async toPinnedApp(id: string, slot: number, path: string): Promise<PinnedApp> {
    let iconDataUrl = await extractAppIconDataUrl(path)
    if (!iconDataUrl) {
      try {
        const icon = await app.getFileIcon(path, { size: 'normal' })
        iconDataUrl = icon.isEmpty() ? null : icon.toDataURL()
      } catch {
        iconDataUrl = null
      }
    }
    return { id, slot, path, name: basename(path).replace(/\.app$/, ''), iconDataUrl }
  }

  private async persist(): Promise<void> {
    const stored: StoredEntry[] = this.items.map((i) => ({ id: i.id, slot: i.slot, path: i.path }))
    await mkdir(dirname(storePath()), { recursive: true })
    await writeFile(storePath(), JSON.stringify(stored), 'utf8')
    this.emit('changed', this.items)
  }
}

export const appLauncherService = new AppLauncherService()
