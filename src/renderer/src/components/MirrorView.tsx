import { useCallback, useEffect, useRef, useState } from 'react'
import { CameraOffIcon } from './icons'

type Status = 'idle' | 'requesting' | 'active' | 'denied' | 'error'

export default function MirrorView(): JSX.Element {
  const streamRef = useRef<MediaStream | null>(null)
  const [status, setStatus] = useState<Status>('idle')

  // The <video> element only mounts once status is 'active', which happens
  // *after* getUserMedia resolves — so a plain useRef would still be null
  // at the moment the stream arrives. A callback ref fires once the element
  // actually exists, so we attach the (already-acquired) stream then.
  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    if (el && streamRef.current) {
      el.srcObject = streamRef.current
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function start(): Promise<void> {
      setStatus('requesting')
      const granted = await window.api.camera.requestAccess()
      if (!granted) {
        if (!cancelled) setStatus('denied')
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          // 16:9 is the built-in camera's native shape, so nothing has to be
          // cropped or rescaled before it reaches the preview.
          video: { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' },
          audio: false
        })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        setStatus('active')
      } catch {
        if (!cancelled) setStatus('error')
      }
    }

    start()

    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [])

  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        // Top padding clears the camera housing below the tab bar.
        padding: '10px 16px 8px'
      }}
    >
      <div
        style={{
          height: '100%',
          aspectRatio: '16 / 9',
          maxWidth: '100%',
          borderRadius: 12,
          overflow: 'hidden',
          background: '#141414',
          border: '1px solid rgba(255,255,255,0.05)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        {status === 'active' ? (
          <video
            ref={attachVideo}
            className="mirror-video"
            autoPlay
            playsInline
            muted
            controls={false}
            disablePictureInPicture
            style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }}
          />
        ) : (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 8,
              color: 'rgba(255,255,255,0.4)'
            }}
          >
            <CameraOffIcon />
            <span style={{ fontSize: 11 }}>
              {status === 'denied' || status === 'error' ? 'Camera access needed' : 'Starting camera…'}
            </span>
            {status === 'denied' && (
              <button
                onClick={() => window.api.camera.openSettings()}
                style={{
                  fontSize: 10,
                  padding: '4px 10px',
                  borderRadius: 6,
                  background: 'rgba(255,255,255,0.1)',
                  color: 'rgba(255,255,255,0.8)'
                }}
              >
                Open Settings
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
