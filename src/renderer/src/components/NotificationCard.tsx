import { useEffect, useRef, useState } from 'react'
import { useStore, QueuedNotice } from '../state/store'
import { isCompactNotice, peekSize } from '../../../shared/layout'
import type { NotchNotice } from '../../../shared/types'

// How long a card hangs from the notch, and how long it lingers after the
// pointer leaves it. Claude and coding agents get longer: they're usually
// read after a glance back from another window.
const SHOW_MS = 5500
const CLAUDE_SHOW_MS = 8000
const AFTER_HOVER_MS = 2500
// A held-back message (see QueuedNotice) goes on screen once its chat has
// been quiet this long, or after MAX_HOLD_MS of nonstop messages so a long
// flood still refreshes now and then.
const SETTLE_MS = 1800
const MAX_HOLD_MS = 6000
// A chat that keeps going can keep its card up, but not past this while
// other notifications are waiting behind it.
const MAX_FRONT_MS = 15000

// Sits under the physical camera notch: nothing readable goes here except
// the narrow wings either side of it.
const STRIP_HEIGHT = 32

/** Claude and the coding agents get the dancing icon. */
function isClaude(notice: NotchNotice): boolean {
  return notice.kind !== 'app'
}

function isAgent(notice: NotchNotice): boolean {
  return notice.kind === 'claude-code' || notice.kind === 'codex'
}

function relativeTime(dateMs: number, now: number): string {
  const mins = Math.floor((now - dateMs) / 60000)
  return mins < 1 ? 'now' : `${mins}m`
}

/** Used when the Claude app isn't installed, so Claude Code still has a face. */
function ClaudeFallbackIcon({ size }: { size: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40">
      <rect width="40" height="40" rx="10" fill="#d97757" />
      <g stroke="#fff" strokeWidth="3.2" strokeLinecap="round">
        <path d="M20 9v22M9 20h22M12.5 12.5l15 15M27.5 12.5l-15 15" />
      </g>
    </svg>
  )
}

/** Codex has no app installed to borrow an icon from: a plain prompt glyph. */
function CodexIcon({ size }: { size: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40">
      <rect width="40" height="40" rx="10" fill="#1c1c1e" stroke="rgba(255,255,255,0.18)" />
      <path d="M11 14l6 6-6 6" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 27h9" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

function AppIcon({ notice, size, count }: { notice: NotchNotice; size: number; count: number }): JSX.Element {
  const dancing = isClaude(notice)
  const small = size < 24
  const badge = small ? 14 : 16
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <div className={dancing ? `pp-dance ${notice.status === 'input' ? 'pp-dance-wait' : ''}` : undefined}>
        {notice.iconDataUrl ? (
          <img src={notice.iconDataUrl} alt="" width={size} height={size} style={{ display: 'block' }} />
        ) : notice.kind === 'codex' ? (
          <CodexIcon size={size} />
        ) : dancing ? (
          <ClaudeFallbackIcon size={size} />
        ) : (
          <div style={{ width: size, height: size, borderRadius: size / 4, background: 'rgba(255,255,255,0.12)' }} />
        )}
      </div>
      {dancing && notice.status === 'done' && (
        <>
          <span className="pp-spark" style={{ left: -3, top: 2 }} />
          <span className="pp-spark" style={{ right: -4, top: -2, animationDelay: '0.35s' }} />
          <span className="pp-spark" style={{ right: 0, bottom: -3, animationDelay: '0.7s' }} />
        </>
      )}
      {count > 1 && (
        <span
          key={count}
          className="pp-bump"
          style={{
            position: 'absolute',
            top: -5,
            right: small ? -7 : -6,
            minWidth: badge,
            height: badge,
            padding: small ? '0 3px' : '0 4px',
            borderRadius: badge / 2,
            background: '#ff453a',
            color: '#fff',
            fontSize: small ? 9 : 10,
            fontWeight: 700,
            lineHeight: `${badge}px`,
            textAlign: 'center',
            boxShadow: '0 0 0 2px #000'
          }}
        >
          {count}
        </span>
      )}
    </div>
  )
}

function StatusPill({ status }: { status: 'done' | 'input' }): JSX.Element {
  const done = status === 'done'
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        fontSize: 10.5,
        fontWeight: 600,
        color: done ? '#30d158' : '#ff9f0a'
      }}
    >
      <span
        className={done ? undefined : 'pp-pulse'}
        style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' }}
      />
      {done ? 'Done' : 'Needs you'}
    </span>
  )
}

export default function NotificationCard({ queued, waiting }: { queued: QueuedNotice; waiting: number }): JSX.Element {
  const { notice, latest, count, shownAt } = queued
  const dismissNotice = useStore((s) => s.dismissNotice)
  const settleNotice = useStore((s) => s.settleNotice)
  const peekHover = useStore((s) => s.peekHover)
  const [now, setNow] = useState(Date.now())
  const hoveredOnce = useRef(false)
  const mountedAt = useRef(Date.now())
  const claude = isClaude(notice)
  const held = latest.id !== notice.id

  // A held-back message goes on screen once the chat has been quiet for a
  // moment; every new arrival restarts that wait (up to MAX_HOLD_MS). Not
  // while the pointer is on the card: the text shouldn't change mid-read.
  useEffect(() => {
    if (!held || peekHover) return
    const ms = Math.max(0, Math.min(SETTLE_MS, MAX_HOLD_MS - (Date.now() - shownAt)))
    const timer = setTimeout(settleNotice, ms)
    return () => clearTimeout(timer)
  }, [held, latest.id, shownAt, peekHover, settleNotice])

  // Auto-dismiss, paused while the pointer is on the card. New text on the
  // card, or another message landing on it, starts the clock over.
  useEffect(() => {
    hoveredOnce.current = false
  }, [notice.id])
  useEffect(() => {
    if (peekHover) {
      hoveredOnce.current = true
      return
    }
    let ms = hoveredOnce.current ? AFTER_HOVER_MS : claude ? CLAUDE_SHOW_MS : SHOW_MS
    if (waiting > 0) ms = Math.min(ms, Math.max(0, MAX_FRONT_MS - (Date.now() - mountedAt.current)))
    const timer = setTimeout(dismissNotice, ms)
    return () => clearTimeout(timer)
  }, [notice.id, latest.id, peekHover, dismissNotice, claude, waiting])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  const open = (): void => {
    if (!isAgent(notice)) window.api.notifications.openApp(notice)
    dismissNotice()
  }

  // Chat apps like WhatsApp get one row: sender and message side by side.
  const compact = isCompactNotice(notice.bundleId)
  const size = peekSize(notice.bundleId)
  const padX = compact ? 16 : 20
  const wingStyle = { fontSize: 10.5, color: 'rgba(255,255,255,0.5)', whiteSpace: 'nowrap' as const }
  const agent = isAgent(notice)
  const title = agent ? notice.subtitle || notice.appName : notice.title || notice.appName
  const subtitle = agent ? '' : notice.subtitle

  return (
    <div
      onClick={open}
      style={{
        position: 'absolute',
        top: 0,
        left: '50%',
        width: size.width,
        height: size.height,
        marginLeft: -size.width / 2,
        cursor: 'default',
        display: 'flex',
        flexDirection: 'column'
      }}
    >
      {/* Wings either side of the camera */}
      <div
        style={{
          height: STRIP_HEIGHT,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: `0 ${padX}px`
        }}
      >
        <span style={wingStyle}>{notice.appName}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {waiting > 0 && <span style={wingStyle}>+{waiting}</span>}
          {peekHover ? (
            <button
              title="Dismiss"
              onClick={(e) => {
                e.stopPropagation()
                dismissNotice()
              }}
              style={{
                width: 18,
                height: 18,
                borderRadius: '50%',
                background: 'rgba(255,255,255,0.14)',
                color: 'rgba(255,255,255,0.8)',
                fontSize: 12,
                lineHeight: '18px',
                textAlign: 'center'
              }}
            >
              ×
            </button>
          ) : notice.status ? (
            <StatusPill status={notice.status} />
          ) : (
            <span style={wingStyle}>{relativeTime(notice.dateMs, now)}</span>
          )}
        </span>
      </div>

      {compact ? (
        <div style={{ display: 'flex', gap: 8, padding: `2px ${padX}px 0`, alignItems: 'center' }}>
          <AppIcon notice={notice} size={18} count={count} />
          <div
            style={{
              minWidth: 0,
              flex: 1,
              fontSize: 12,
              lineHeight: '18px',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis'
            }}
          >
            <span style={{ fontWeight: 600, color: '#fff' }}>{title}</span>
            <span style={{ color: 'rgba(255,255,255,0.68)', marginLeft: 7 }}>{notice.body}</span>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 10, padding: `3px ${padX}px 0`, alignItems: 'flex-start' }}>
          <AppIcon notice={notice} size={28} count={count} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                fontSize: 12.5,
                lineHeight: '16px',
                fontWeight: 600,
                color: '#fff',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              {title}
              {subtitle && <span style={{ fontWeight: 400, color: 'rgba(255,255,255,0.55)' }}> · {subtitle}</span>}
            </div>
            <div
              style={{
                fontSize: 11.5,
                lineHeight: '15px',
                color: 'rgba(255,255,255,0.68)',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                marginTop: 1
              }}
            >
              {notice.body}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
