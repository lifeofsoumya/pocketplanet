import { useEffect, useState } from 'react'
import { PlaybackState } from '../../../shared/types'

// Twice a second is plenty for an m:ss readout and a progress bar a few
// hundred pixels wide. (This used to re-render on every animation frame —
// 60 React renders a second for as long as music played.)
const TICK_MS = 500

function compute(playback: PlaybackState): number {
  if (!playback.playing) return playback.elapsedTime
  const seconds =
    playback.elapsedTime + ((Date.now() - playback.timestamp) / 1000) * (playback.playbackRate || 1)
  return Math.min(Math.max(seconds, 0), playback.duration || seconds)
}

export function useElapsed(playback: PlaybackState): number {
  const [elapsed, setElapsed] = useState(() => compute(playback))

  useEffect(() => {
    setElapsed(compute(playback))
    if (!playback.playing) return
    const timer = setInterval(() => setElapsed(compute(playback)), TICK_MS)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback.playing, playback.elapsedTime, playback.timestamp, playback.playbackRate, playback.duration])

  return elapsed
}
