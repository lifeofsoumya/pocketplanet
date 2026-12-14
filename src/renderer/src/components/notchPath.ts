// Concave radius at the top corners — this is what makes the shape look
// like it grows out of the screen edge instead of meeting it at a hard 90°
// angle. The top corners curve *inward* (the shape narrows right at y=0),
// then the bottom corners round outward normally.
const TOP_RADIUS = 6

// The notch outline as an open path: down the left side from the screen
// edge, along the bottom, back up the right side. No segment along y=0, so
// stroking it draws the rim without a line across the top of the screen.
export function buildRimPath(width: number, height: number, bottomRadius: number): string {
  const w = Math.max(width, 1)
  const h = Math.max(height, 1)
  const tr = Math.max(0, Math.min(TOP_RADIUS, w / 2, h / 2))
  const br = Math.max(0, Math.min(bottomRadius, w / 2 - tr, h - tr))
  return (
    `M 0 0 ` +
    `Q ${tr} 0 ${tr} ${tr} ` +
    `L ${tr} ${h - br} ` +
    `Q ${tr} ${h} ${tr + br} ${h} ` +
    `L ${w - tr - br} ${h} ` +
    `Q ${w - tr} ${h} ${w - tr} ${h - br} ` +
    `L ${w - tr} ${tr} ` +
    `Q ${w - tr} 0 ${w} 0`
  )
}

// The closed shape the shell is clipped to.
export function buildNotchPath(width: number, height: number, bottomRadius: number): string {
  return `${buildRimPath(width, height, bottomRadius)} L 0 0 Z`
}
