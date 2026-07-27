import { powerSaveBlocker } from 'electron'

// macOS App Naps the process once it's gone unfocused and idle for a while —
// the notch window is never key (see notchWindow.ts), so it's always a
// candidate. Napping doesn't just coalesce timers, it drops the whole
// process's scheduling priority, so the first hover after a long idle stretch
// has to "wake up" before the open animation and tab content can mount at
// normal speed — that's the stutter this exists to avoid. The tradeoff is a
// small constant cost: the 40ms hover-poll timer (see hover.ts) keeps firing
// at full rate around the clock instead of being throttled down while idle.
let blockerId: number | null = null

export function setSmoothOpen(enabled: boolean): void {
  if (enabled) {
    if (blockerId !== null) return
    blockerId = powerSaveBlocker.start('prevent-app-suspension')
  } else {
    if (blockerId === null) return
    powerSaveBlocker.stop(blockerId)
    blockerId = null
  }
}
