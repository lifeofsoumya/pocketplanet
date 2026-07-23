import { app, nativeImage } from 'electron'
import { statSync } from 'fs'
import { basename } from 'path'
import { randomUUID } from 'crypto'
import { EventEmitter } from 'events'
import { ShelfItem } from '../shared/types'

export class ShelfService extends EventEmitter {
  private items: ShelfItem[] = []

  getAll(): ShelfItem[] {
    return this.items
  }

  async addPaths(paths: string[]): Promise<ShelfItem[]> {
    const added: ShelfItem[] = []
    for (const path of paths) {
      if (this.items.some((i) => i.path === path)) continue
      let isDirectory = false
      try {
        isDirectory = statSync(path).isDirectory()
      } catch {
        continue
      }

      let iconDataUrl: string | null = null
      try {
        const icon = await app.getFileIcon(path, { size: 'normal' })
        iconDataUrl = icon.toDataURL()
      } catch {
        iconDataUrl = null
      }

      const item: ShelfItem = {
        id: randomUUID(),
        path,
        name: basename(path),
        isDirectory,
        iconDataUrl
      }
      this.items.push(item)
      added.push(item)
    }
    if (added.length) this.emit('changed', this.items)
    return added
  }

  remove(id: string): void {
    const before = this.items.length
    this.items = this.items.filter((i) => i.id !== id)
    if (this.items.length !== before) this.emit('changed', this.items)
  }

  clear(): void {
    this.items = []
    this.emit('changed', this.items)
  }

  findIcon(path: string): Electron.NativeImage {
    const item = this.items.find((i) => i.path === path)
    if (item?.iconDataUrl) return nativeImage.createFromDataURL(item.iconDataUrl)
    return nativeImage.createEmpty()
  }
}

export const shelfService = new ShelfService()
