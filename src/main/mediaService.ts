import { spawn, execFile, ChildProcessByStdio } from 'child_process'
import { Readable } from 'stream'
import { EventEmitter } from 'events'
import { getMediaAdapterPaths } from './resourcePaths'
import { EMPTY_PLAYBACK_STATE, PlaybackState } from '../shared/types'

interface AdapterPayload {
  title?: string
  artist?: string
  album?: string
  duration?: number
  elapsedTime?: number
  shuffleMode?: number
  repeatMode?: number
  artworkData?: string
  artworkMimeType?: string
  timestamp?: string
  playbackRate?: number
  playing?: boolean
  parentApplicationBundleIdentifier?: string
  bundleIdentifier?: string
}

interface AdapterLine {
  type: string
  diff: boolean
  payload: AdapterPayload
}

// Wraps mediaremote-adapter.pl + MediaRemoteAdapter.framework, which taps
// macOS's system-wide Now Playing center. Every app that supports the Web
// MediaSession API (Chrome/Safari playing YouTube Music, Spotify Web, etc.)
// as well as native apps (Spotify, Apple Music) reports into that same
// center — so one adapter covers all of them.
export class MediaService extends EventEmitter {
  private state: PlaybackState = { ...EMPTY_PLAYBACK_STATE }
  private streamProcess: ChildProcessByStdio<null, Readable, Readable> | null = null
  private buffer = ''
  private stopping = false

  start(): void {
    this.stopping = false
    const { script, framework } = getMediaAdapterPaths()
    const child = spawn('perl', [script, framework, 'stream', '--debounce=100'], {
      stdio: ['ignore', 'pipe', 'pipe']
    })

    child.stdout.on('data', (chunk: Buffer) => this.handleChunk(chunk))
    child.stderr.on('data', (chunk: Buffer) => {
      console.error('[mediaremote-adapter]', chunk.toString())
    })
    child.on('exit', (code) => {
      this.streamProcess = null
      // stop() already killed this on purpose (e.g. app quitting) — don't
      // spawn a replacement, or the new child's open stdio pipes keep the
      // process alive and the app never actually quits.
      if (this.stopping) return
      console.warn('[mediaremote-adapter] stream exited with code', code)
      // Auto-restart after a short delay if the app is still running.
      setTimeout(() => {
        if (!this.streamProcess) this.start()
      }, 2000)
    })

    this.streamProcess = child
  }

  stop(): void {
    this.stopping = true
    this.streamProcess?.kill()
    this.streamProcess = null
  }

  getState(): PlaybackState {
    return this.state
  }

  async togglePlayPause(): Promise<void> {
    await this.send(2)
  }
  async play(): Promise<void> {
    await this.send(0)
  }
  async pause(): Promise<void> {
    await this.send(1)
  }
  async nextTrack(): Promise<void> {
    await this.send(4)
  }
  async previousTrack(): Promise<void> {
    await this.send(5)
  }

  async seek(positionSeconds: number): Promise<void> {
    const micros = Math.round(positionSeconds * 1_000_000)
    await this.run(['seek', String(micros)])
  }

  async setShuffle(mode: number): Promise<void> {
    await this.run(['shuffle', String(mode)])
  }

  async setRepeat(mode: number): Promise<void> {
    await this.run(['repeat', String(mode)])
  }

  private async send(commandId: number): Promise<void> {
    await this.run(['send', String(commandId)])
  }

  private run(args: string[]): Promise<void> {
    const { script, framework } = getMediaAdapterPaths()
    return new Promise((resolvePromise) => {
      execFile('perl', [script, framework, ...args], (error) => {
        if (error) console.error('[mediaremote-adapter]', error.message)
        resolvePromise()
      })
    })
  }

  private handleChunk(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8')
    let newlineIndex: number
    while ((newlineIndex = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, newlineIndex).trim()
      this.buffer = this.buffer.slice(newlineIndex + 1)
      if (!line) continue
      this.handleLine(line)
    }
  }

  private handleLine(line: string): void {
    let parsed: AdapterLine
    try {
      parsed = JSON.parse(line)
    } catch {
      return
    }
    if (parsed.type !== 'data') return

    const p = parsed.payload
    const prev = this.state

    // Nominally a diff:false message is a complete, authoritative snapshot,
    // so anything it omits should mean "not currently set" — that's how the
    // adapter protocol is documented to work. In practice this adapter intermittently emits
    // diff:false snapshots missing fields — sometimes all of them — while a
    // track is genuinely still playing, and once a field gets defaulted away
    // it never recovers: later diff:true updates only carry *changed*
    // fields, so they never re-supply it. So every field here just prefers
    // the new value when given and otherwise keeps whatever's cached,
    // regardless of diff. Worst case a track that truly stops lingers a beat
    // longer than ideal, which is far less jarring than the
    // visualizer/thumbnail vanishing mid-song.
    const next: PlaybackState = {
      bundleIdentifier: p.parentApplicationBundleIdentifier ?? p.bundleIdentifier ?? prev.bundleIdentifier,
      title: p.title ?? prev.title,
      artist: p.artist ?? prev.artist,
      album: p.album ?? prev.album,
      duration: p.duration ?? prev.duration,
      elapsedTime: p.elapsedTime ?? prev.elapsedTime,
      timestamp: p.timestamp ? Date.parse(p.timestamp) : prev.timestamp,
      playing: p.playing ?? prev.playing,
      playbackRate: p.playbackRate ?? prev.playbackRate,
      shuffleMode: p.shuffleMode ?? prev.shuffleMode,
      repeatMode: p.repeatMode ?? prev.repeatMode,
      artworkDataUrl: p.artworkData
        ? `data:${p.artworkMimeType ?? 'image/jpeg'};base64,${p.artworkData.trim()}`
        : prev.artworkDataUrl
    }

    // Auto-recover on a track change: whenever the title actually changes
    // (you hit next/previous, or it auto-advanced) treat it as playing unless
    // the source EXPLICITLY says paused. New-track updates routinely omit the
    // `playing` flag, which would otherwise inherit a stale/stuck `false` and
    // leave the visualizer dead on a song that's genuinely playing. A track
    // switch is exactly the moment to re-assert playback — so pressing
    // next/prev brings the visualizer back, which is what you'd expect.
    const trackChanged = Boolean(next.title) && next.title !== prev.title
    if (trackChanged && p.playing === undefined) {
      next.playing = true
    }

    this.state = next
    this.emit('state', next)
  }
}

export const mediaService = new MediaService()
