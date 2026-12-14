import type { DeviceType, OutputKind } from '../../../shared/types'

type IconProps = { size?: number }
const stroke = { stroke: 'currentColor', strokeWidth: 1.8, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** Speaker with 0–3 waves for the level, or a cross when muted. */
export function SpeakerIcon({ size = 16, level, muted }: IconProps & { level: number; muted: boolean }): JSX.Element {
  const waves = muted || level <= 0 ? 0 : level < 0.34 ? 1 : level < 0.67 ? 2 : 3
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" fill="currentColor" />
      {muted || level <= 0 ? (
        <path d="M16 9.5l5 5M21 9.5l-5 5" {...stroke} />
      ) : (
        <>
          {waves >= 1 && <path d="M15 9.8a3.2 3.2 0 0 1 0 4.4" {...stroke} />}
          {waves >= 2 && <path d="M17.3 7.6a6.4 6.4 0 0 1 0 8.8" {...stroke} opacity={0.9} />}
          {waves >= 3 && <path d="M19.6 5.4a9.6 9.6 0 0 1 0 13.2" {...stroke} opacity={0.8} />}
        </>
      )}
    </svg>
  )
}

export function SunIcon({ size = 16, level = 1 }: IconProps & { level?: number }): JSX.Element {
  const rays = [0, 45, 90, 135, 180, 225, 270, 315]
  const len = 1.6 + 1.4 * level
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="4" fill="currentColor" />
      {rays.map((deg) => (
        <line
          key={deg}
          x1="12"
          y1={12 - 6.5}
          x2="12"
          y2={12 - 6.5 - len}
          transform={`rotate(${deg} 12 12)`}
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      ))}
    </svg>
  )
}

export function BoltIcon({ size = 14 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path d="M13.5 2 5 13.5h6L10 22l9-12h-6.2z" fill="currentColor" />
    </svg>
  )
}

/** Battery outline filled to `percent`, with a bolt while charging. */
export function BatteryIcon({
  size = 22,
  percent,
  charging = false,
  color
}: IconProps & { percent: number; charging?: boolean; color: string }): JSX.Element {
  const w = 17 * Math.max(0, Math.min(100, percent)) / 100
  return (
    <svg width={size} height={size * 0.55} viewBox="0 0 26 14">
      <rect x="0.75" y="0.75" width="21.5" height="12.5" rx="3.5" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" fill="none" />
      <rect x="23.5" y="4.5" width="2" height="5" rx="1" fill="currentColor" fillOpacity="0.45" />
      <rect x="2.75" y="2.75" width={Math.max(w, 1.5)} height="8.5" rx="2" fill={color} />
      {charging && <path d="M12.6 2.2 8.4 7.6h3.1l-.9 4.2 4.3-5.5h-3.1z" fill="#fff" stroke="#000" strokeWidth="0.6" />}
    </svg>
  )
}

export function HeadphonesIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path d="M4 15v-3a8 8 0 0 1 16 0v3" {...stroke} />
      <rect x="3" y="14" width="5" height="7" rx="2" fill="currentColor" />
      <rect x="16" y="14" width="5" height="7" rx="2" fill="currentColor" />
    </svg>
  )
}

export function AirPodsIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path d="M7.5 3.5a3.5 3.5 0 0 0-1 6.86V19a1.5 1.5 0 0 0 3 0v-9.6A3.5 3.5 0 0 0 7.5 3.5z" fill="currentColor" />
      <path d="M16.5 3.5a3.5 3.5 0 0 1 1 6.86V19a1.5 1.5 0 0 1-3 0v-9.6a3.5 3.5 0 0 1 2-5.9z" fill="currentColor" />
    </svg>
  )
}

export function MouseIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="6" y="2.5" width="12" height="19" rx="6" {...stroke} />
      <path d="M12 6.5v3.5" {...stroke} />
    </svg>
  )
}

export function KeyboardIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="2" y="6" width="20" height="12" rx="2.5" {...stroke} />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" {...stroke} strokeWidth={2} />
    </svg>
  )
}

export function TrackpadIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="3" y="5" width="18" height="14" rx="2.5" {...stroke} />
    </svg>
  )
}

export function GamepadIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path d="M7 7h10a5 5 0 0 1 4.9 6l-.8 4a2.5 2.5 0 0 1-4.3 1.2L14.5 16h-5l-2.3 2.2A2.5 2.5 0 0 1 2.9 17l-.8-4A5 5 0 0 1 7 7z" {...stroke} />
      <path d="M8 10v4M6 12h4" {...stroke} />
      <path d="M16 11h.01M18 13h.01" {...stroke} strokeWidth={2.4} />
    </svg>
  )
}

export function SpeakerBoxIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="5" y="2.5" width="14" height="19" rx="3" {...stroke} />
      <circle cx="12" cy="14.5" r="3.2" {...stroke} />
      <path d="M12 6.5h.01" {...stroke} strokeWidth={2.4} />
    </svg>
  )
}

export function DisplayIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="2.5" y="4" width="19" height="13" rx="2" {...stroke} />
      <path d="M9 21h6M12 17v4" {...stroke} />
    </svg>
  )
}

export function AirPlayIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path d="M6 17H4.5A2.5 2.5 0 0 1 2 14.5v-8A2.5 2.5 0 0 1 4.5 4h15A2.5 2.5 0 0 1 22 6.5v8a2.5 2.5 0 0 1-2.5 2.5H18" {...stroke} />
      <path d="M12 14l5 6H7z" fill="currentColor" />
    </svg>
  )
}

export function PhoneIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="6.5" y="2" width="11" height="20" rx="2.5" {...stroke} />
      <path d="M11 18.5h2" {...stroke} />
    </svg>
  )
}

export function BluetoothIcon({ size = 16 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path d="M7 7l10 10-5 4V3l5 4L7 17" {...stroke} />
    </svg>
  )
}

export function CalendarIcon({ size = 14 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" {...stroke} strokeWidth={1.6} />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" {...stroke} strokeWidth={1.6} />
    </svg>
  )
}

export function VideoIcon({ size = 13 }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="2" y="6" width="14" height="12" rx="2.5" fill="currentColor" />
      <path d="M17 10.5 22 7.5v9l-5-3z" fill="currentColor" />
    </svg>
  )
}

export function DeviceIcon({ type, size = 16 }: IconProps & { type: DeviceType | OutputKind }): JSX.Element {
  switch (type) {
    case 'airpods':
      return <AirPodsIcon size={size} />
    case 'headphones':
      return <HeadphonesIcon size={size} />
    case 'mouse':
      return <MouseIcon size={size} />
    case 'keyboard':
      return <KeyboardIcon size={size} />
    case 'trackpad':
      return <TrackpadIcon size={size} />
    case 'gamepad':
      return <GamepadIcon size={size} />
    case 'speaker':
      return <SpeakerBoxIcon size={size} />
    case 'display':
      return <DisplayIcon size={size} />
    case 'airplay':
      return <AirPlayIcon size={size} />
    case 'phone':
      return <PhoneIcon size={size} />
    default:
      return <BluetoothIcon size={size} />
  }
}

/** Battery color the way iOS does it. */
export function batteryColor(percent: number, charging: boolean): string {
  if (charging) return '#30d158'
  if (percent <= 10) return '#ff453a'
  if (percent <= 20) return '#ff9f0a'
  return '#ffffff'
}
