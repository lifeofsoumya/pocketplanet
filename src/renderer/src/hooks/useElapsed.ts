import { useEffect, useRef, useState } from 'react'
import { PlaybackState } from '../../../shared/types'

export function useElapsed(playback: PlaybackState): number {
  const [elapsed, setElapsed] = useState(playback.elapsedTime)
  const frame = useRef<number>()

  useEffect(() => {
    function tick(): void {
      if (playback.playing) {
        const seconds =
          playback.elapsedTime + ((Date.now() - playback.timestamp) / 1000) * (playback.playbackRate || 1)
        setElapsed(Math.min(Math.max(seconds, 0), playback.duration || seconds))
        frame.current = requestAnimationFrame(tick)
      } else {
        setElapsed(playback.elapsedTime)
      }
    }
    tick()
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current)
    }
  }, [playback.playing, playback.elapsedTime, playback.timestamp, playback.playbackRate, playback.duration])

  return elapsed
}
