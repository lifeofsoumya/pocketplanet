import { app } from 'electron'
import { readFile, writeFile, mkdir } from 'fs/promises'
import { dirname, join } from 'path'

function storePath(): string {
  return join(app.getPath('userData'), 'note.html')
}

// No debounce/queueing here — the renderer already debounces keystrokes
// before invoking this, so every call here is a deliberate, infrequent write.
export class NotesService {
  async get(): Promise<string> {
    try {
      return await readFile(storePath(), 'utf8')
    } catch {
      return ''
    }
  }

  async set(html: string): Promise<void> {
    await mkdir(dirname(storePath()), { recursive: true })
    await writeFile(storePath(), html, 'utf8')
  }
}

export const notesService = new NotesService()
