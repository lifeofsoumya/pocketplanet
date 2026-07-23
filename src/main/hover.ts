import { screen } from 'electron'
import { getWindowBounds } from './notchWindow'
import { IDLE_SIZE, LIVE_SIZE } from '../shared/layout'

// We can't reliably depend on Electron forwarding hover events into a
// click-through, non-activating panel (setIgnoreMouseEvents + forward is
// flaky for this window type). Instead we poll the real global cursor
// position and derive hover purely from screen coordinates.
const POLL_MS = 40

export interface HoverController {
  stop: () => void
  isHovering: () => boolean
}

export function startHoverPolling(opts: {
  isOpen: () => boolean
  isLive: () => boolean
  onEnter: () => void
  onLeave: () => void
}): HoverController {
  let hovering = false

  const timer = setInterval(() => {
    const cursor = screen.getCursorScreenPoint()
    const bounds = getWindowBounds()

    let inside: boolean
    if (opts.isOpen()) {
      // When open, the ENTIRE window counts as "inside" — including the
      // transparent margins around the visible notch shape. This is the fix
      // for the "any interaction pauses my music / next button pauses"
      // bug: the visible panel (OPEN_SIZE) is smaller than the real window
      // (WINDOW_SIZE), so those margins used to fall OUTSIDE the hit region.
      // The moment the cursor entered a margin (trivially easy while dragging
      // an app icon or reaching for a control near an edge), hover fired a
      // false "leave" and flipped the window click-through — and any click
      // there then passed straight through to whatever sits behind the notch.
      // A YouTube/video tab lives dead-center at the top of the screen, right
      // there, and a single stray click on a video toggles pause. Treating
      // the whole window as the hover/interactive area while open means no
      // click near the notch can ever leak through to the app behind it.
      inside =
        cursor.x >= bounds.x &&
        cursor.x <= bounds.x + bounds.width &&
        cursor.y >= bounds.y &&
        cursor.y <= bounds.y + bounds.height
    } else {
      const size = opts.isLive() ? LIVE_SIZE : IDLE_SIZE
      const hitX = bounds.x + (bounds.width - size.width) / 2
      const hitY = bounds.y
      inside =
        cursor.x >= hitX &&
        cursor.x <= hitX + size.width &&
        cursor.y >= hitY &&
        cursor.y <= hitY + size.height
    }

    if (inside && !hovering) {
      hovering = true
      opts.onEnter()
    } else if (!inside && hovering) {
      hovering = false
      opts.onLeave()
    }
  }, POLL_MS)

  return {
    stop: () => clearInterval(timer),
    isHovering: () => hovering
  }
}
