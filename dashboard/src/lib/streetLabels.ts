import type { Coord } from './types'

export function streetAnchor(name: string, [x, y]: Coord, [a, b]: Coord) {
  let angle = Math.atan2(b - y, a - x)
  if (Math.abs(angle) > Math.PI / 2) angle += Math.PI
  return { name, x, y, angle, length: Math.hypot(a - x, b - y) }
}

type Anchor = ReturnType<typeof streetAnchor>

// Reserve positions from coarse to fine scales. Zooming in can only add labels.
export function streetLabels(streets: Anchor[], landmarks: Coord[]) {
  const anchors = streets.map((street) => ({ ...street, minScale: Infinity }))
  anchors.sort((a, b) => a.x - b.x)
  for (let scale = 0.06; scale <= 256; scale *= 1.125) {
    const candidates = anchors.filter((a) => a.length * scale >= 30)
    let first = 0
    next: for (const street of candidates) {
      if (street.minScale !== Infinity) continue
      const { x, y, name } = street
      while ((x - candidates[first].x) * scale >= 360) first++
      for (let i = first; i < candidates.length; i++) {
        const other = candidates[i]
        const dx = (other.x - x) * scale
        if (dx >= 360) break
        if (other.minScale === Infinity) continue
        const gap = name === other.name ? 360 : 90
        if (dx ** 2 + ((y - other.y) * scale) ** 2 < gap ** 2) continue next
      }
      if (landmarks.some(([u, v]) => Math.hypot(x - u, y - v) * scale < 90)) continue
      street.minScale = scale
    }
  }
  return anchors.sort((a, b) => a.minScale - b.minScale)
}
