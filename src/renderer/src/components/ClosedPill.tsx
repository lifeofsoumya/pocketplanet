import { useStore } from '../state/store'
import { useDominantColor } from '../hooks/useDominantColor'
import Visualizer from './Visualizer'

export default function ClosedPill(): JSX.Element {
  const playback = useStore((s) => s.playback)
  // Only show the artwork + visualizer while actively playing, matching the
  // pill's "live" width in NotchShell. Paused → the pill is idle-sized and
  // hidden behind the notch, so it renders empty rather than cramming the
  // content into a too-narrow shape.
  const isLive = Boolean(playback.title) && playback.playing
  const accentColor = useDominantColor(playback.artworkDataUrl)

  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: isLive ? 'space-between' : 'center',
        padding: isLive ? '0 12px' : 0
      }}
    >
      {isLive ? (
        <>
          <div
            style={{
              width: 20,
              height: 20,
              borderRadius: 5,
              overflow: 'hidden',
              flexShrink: 0,
              background: '#000000'
            }}
          >
            {playback.artworkDataUrl && (
              <img
                src={playback.artworkDataUrl}
                alt=""
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            )}
          </div>
          <Visualizer playing={playback.playing} color={accentColor} />
        </>
      ) : null}
    </div>
  )
}
