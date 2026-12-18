export type Fix = [number, number, number]
export type Tracks = Record<string, Fix[]>
export function position(points: Fix[], at: number) {
  let lo = 0,
    hi = points.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid][0] < at) lo = mid + 1
    else hi = mid
  }
  const a = points[lo - 1],
    b = points[lo]
  if (b?.[0] === at) return { x: b[1] / 10, y: b[2] / 10, actual: true }
  if (!a || at - a[0] > 45000) return null
  if (!b || b[0] - a[0] > 45000)
    return { x: a[1] / 10, y: a[2] / 10, actual: false, lastKnown: true }
  const t = (at - a[0]) / (b[0] - a[0])
  return { x: (a[1] + (b[1] - a[1]) * t) / 10, y: (a[2] + (b[2] - a[2]) * t) / 10, actual: false }
}
