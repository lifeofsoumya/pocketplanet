import { useCallback, useRef, useState } from 'react'
import { useStore } from '../state/store'
import { useElapsed } from '../hooks/useElapsed'
import { useDominantColor } from '../hooks/useDominantColor'
import { PlayIcon, PauseIcon, NextIcon, PrevIcon, ShuffleIcon, RepeatIcon, MusicIcon } from './icons'
import AppShortcuts from './AppShortcuts'

// The album is clamped so a long one can't push the artist out of a line this
// narrow. The ellipsis has to be conditional though: appending it
// unconditionally meant a track with no album at all rendered as "Artist...",
// and one with a short album claimed to be truncated when it wasn't.
function subtitle(artist: string, album: string): string {
  const short = album.length > 10 ? `${album.slice(0, 10)}…` : album
  return [artist, short].filter(Boolean).join(' | ')
}

// The artwork's colour as a translucent tint, for the glow behind the player.
function withAlpha(rgb: string, alpha: number): string {
  return rgb.replace(/^rgb\((.*)\)$/, `rgba($1, ${alpha})`)
}

function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) seconds = 0
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

export default function MusicView(): JSX.Element {
  const playback = useStore((s) => s.playback)
  const showAppShortcuts = useStore((s) => s.settings.showAppShortcuts)
  const elapsed = useElapsed(playback)
  const artColor = useDominantColor(playback.artworkDataUrl)
  const hasTrack = Boolean(playback.title)
  const barRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const [dragRatio, setDragRatio] = useState(0)

  const ratio = playback.duration > 0 ? (dragging ? dragRatio : elapsed / playback.duration) : 0

  const seekFromEvent = useCallback(
    (clientX: number) => {
      const el = barRef.current
      if (!el || !playback.duration) return 0
      const rect = el.getBoundingClientRect()
      const r = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1)
      return r
    },
    [playback.duration]
  )

  const handlePointerDown = (e: React.PointerEvent): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
    setDragRatio(seekFromEvent(e.clientX))
  }
  const handlePointerMove = (e: React.PointerEvent): void => {
    if (!dragging) return
    setDragRatio(seekFromEvent(e.clientX))
  }
  const handlePointerUp = (e: React.PointerEvent): void => {
    if (!dragging) return
    const r = seekFromEvent(e.clientX)
    setDragging(false)
    window.api.media.seek(r * playback.duration)
  }

  const player = !hasTrack ? (
    <div
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        color: 'rgba(255,255,255,0.35)'
      }}
    >
      <MusicIcon size={22} />
      <span style={{ fontSize: 11 }}>Nothing playing</span>
    </div>
  ) : (
    <div style={{ display: 'flex', gap: 12, height: '100%' }}>
      <div
        style={{
          width: 74,
          height: 74,
          borderRadius: 10,
          overflow: 'hidden',
          flexShrink: 0,
          background: 'rgba(255,255,255,0.06)',
          boxShadow: '0 8px 20px rgba(0,0,0,0.35)',
          marginTop: '12px'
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

      {/* Anchored from the top (not vertically centered) so if this ever
          runs tight on height again, the title never clips — only the
          controls row would crowd, which is far less noticeable. */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', minWidth: 0, 'marginTop': '5px', transform: 'translateY(3px)' }}>
        <div style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {playback.title}
        </div>
        <div
          style={{
            fontSize: 11,
            color: 'rgba(255,255,255,0.55)',
            marginTop: 1,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {subtitle(playback.artist, playback.album)}
        </div>

        <div
          ref={barRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          style={{
            marginTop: 8,
            height: 10,
            display: 'flex',
            alignItems: 'center',
            cursor: 'pointer',
            transform: 'translateY(2px)'
          }}
        >
          <div style={{ width: '100%', height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.15)', position: 'relative' }}>
            <div
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                bottom: 0,
                width: `${ratio * 100}%`,
                borderRadius: 2,
                background: 'rgba(255,255,255,0.9)'
              }}
            />
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9, color: 'rgba(255,255,255,0.4)', marginTop: 3 }}>
          <span>{formatTime(dragging ? dragRatio * playback.duration : elapsed)}</span>
          <span>{formatTime(playback.duration)}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 6 }}>
          <button
            onClick={() => window.api.media.setShuffle(playback.shuffleMode === 1 ? 2 : 1)}
            style={{ opacity: playback.shuffleMode === 1 ? 0.35 : 0.9 }}
            title="Shuffle"
          >
            <ShuffleIcon size={12} />
          </button>
          <button onClick={() => window.api.media.command('previous')} title="Previous">
            <PrevIcon size={14} />
          </button>
          <button
            onClick={() => window.api.media.command('toggle')}
            title={playback.playing ? 'Pause' : 'Play'}
            style={{
              width: 28,
              height: 28,
              borderRadius: '50%',
              background: 'rgba(255,255,255,0.95)',
              color: '#0a0a0a',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            {playback.playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
          </button>
          <button onClick={() => window.api.media.command('next')} title="Next">
            <NextIcon size={14} />
          </button>
          <button
            onClick={() => window.api.media.setRepeat(playback.repeatMode === 0 ? 3 : 0)}
            style={{ opacity: playback.repeatMode && playback.repeatMode > 0 ? 0.9 : 0.35 }}
            title="Repeat"
          >
            <RepeatIcon size={12} />
          </button>
        </div>
      </div>
    </div>
  )

  return (
    <div style={{ position: 'relative', display: 'flex', height: '100%', padding: '2px 16px 8px' }}>
      {/* A faint wash of the artwork's colour, centred on the artwork and
          fading out well before the view's edges so it never shows a seam
          against the tab bar or the panel's rim. */}
      <div
        aria-hidden
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          opacity: hasTrack && artColor ? 1 : 0,
          transition: 'opacity 600ms ease',
          background: artColor
            ? `radial-gradient(ellipse 240px 130px at 53px 51px, ${withAlpha(artColor, 0.2)}, ${withAlpha(artColor, 0.07)} 45%, transparent 75%)`
            : undefined
        }}
      />
      <div style={{ position: 'relative', width: showAppShortcuts ? '50%' : '100%', minWidth: 0 }}>{player}</div>
      {showAppShortcuts && (
        <div
          style={{
            position: 'relative',
            width: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderLeft: '1px solid rgba(255,255,255,0.08)',
            paddingLeft: 14,
            marginLeft: 14
          }}
        >
          <AppShortcuts />
        </div>
      )}
    </div>
  )
}
