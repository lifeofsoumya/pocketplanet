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
