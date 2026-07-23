import { app } from 'electron'
import { readFile, writeFile, mkdir } from 'fs/promises'
import { dirname, join } from 'path'
import { EventEmitter } from 'events'
import { AppSettings, DEFAULT_SETTINGS } from '../shared/types'

function storePath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export class SettingsService extends EventEmitter {
  private settings: AppSettings = { ...DEFAULT_SETTINGS }

  async load(): Promise<void> {
    try {
      const raw = await readFile(storePath(), 'utf8')
      this.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) }
    } catch {
      this.settings = { ...DEFAULT_SETTINGS }
    }
  }

  get(): AppSettings {
    return this.settings
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    this.settings = { ...this.settings, ...patch }
    await mkdir(dirname(storePath()), { recursive: true })
    await writeFile(storePath(), JSON.stringify(this.settings), 'utf8')
    this.emit('changed', this.settings)
    return this.settings
  }
}

export const settingsService = new SettingsService()
