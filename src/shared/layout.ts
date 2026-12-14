// Shared between main (window creation + hover hit-testing) and renderer
// (the actual animated shape) so the two never drift apart.
//
// Three visual states, matching a MacBook's physical camera notch:
//   idle  — narrower than the real notch, so it's fully hidden behind it.
//   live  — something's playing: same height as idle, but wide enough that
//           the artwork/visualizer peek out on either side of the notch.
//   open  — clicked/hovered: the full expanded panel.
export const WINDOW_SIZE = { width: 600, height: 195 }
export const IDLE_SIZE = { width: 188, height: 32 }
export const LIVE_SIZE = { width: 250, height: IDLE_SIZE.height }
export const OPEN_SIZE = { width: 540, height: 136 }
// The Mirror tab gets a taller panel so the camera preview is big enough to
// actually check yourself in. Must stay within WINDOW_SIZE.height.
export const MIRROR_OPEN_SIZE = { width: OPEN_SIZE.width, height: 192 }
// Volume/brightness: the closed notch grows sideways, icon in the left wing,
// level bar in the right one.
export const HUD_SIZE = { width: 340, height: IDLE_SIZE.height }
// Charging, low battery and the next meeting: same idea, a little narrower.
export const WING_SIZE = { width: 320, height: IDLE_SIZE.height }
// A device that connected, or a meeting about to start: a short card hanging
// from the notch.
export const ACTIVITY_CARD_SIZE = { width: 360, height: 76 }
// A notification hanging from the closed notch: the top strip sits beside
// the camera, the message itself below it.
export const PEEK_SIZE = { width: 392, height: 94 }
// Chat apps whose messages are mostly a few words get a single-line card:
// sender and message on one row, barely bigger than the closed notch.
export const PEEK_COMPACT_SIZE = { width: 340, height: 62 }
const COMPACT_NOTICE_APPS = ['net.whatsapp.whatsapp', 'desktop.whatsapp']

/** Bundle ids reach us lowercased (see notifications.rs). */
export function isCompactNotice(bundleId: string): boolean {
  return COMPACT_NOTICE_APPS.includes(bundleId.toLowerCase())
}

export function peekSize(bundleId: string): { width: number; height: number } {
  return isCompactNotice(bundleId) ? PEEK_COMPACT_SIZE : PEEK_SIZE
}
