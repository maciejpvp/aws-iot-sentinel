import type { Camera } from './map'
import type { Cluster } from './release'
import { detailZoom } from './spatial.ts'

export function wheelZoom(z: number, mode: number, delta: number) {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? 120 : 1)
  const step = Math.max(-120, Math.min(120, pixels))
  return Math.max(0.82, Math.min(110, z * Math.exp(-step / 490)))
}

// Cursor offset in map units at zoom 1.
export function zoomAt(camera: Camera, z: number, x: number, y: number): Camera {
  const shift = 1 / camera.z - 1 / z
  return { ...camera, cx: camera.cx + x * shift, cy: camera.cy + y * shift, z }
}

export function areaView(
  cells: Cluster[],
  area: string,
  side: number,
  frame?: { W: number; H: number; z: number; scale: number },
): Camera | undefined {
  const local = cells.filter((cell) => cell.Area === area)
  if (!local.length) return
  const xs = local.map((c) => c.X),
    ys = local.map((c) => c.Y)
  const left = Math.min(...xs),
    right = Math.max(...xs)
  const bottom = Math.min(...ys),
    top = Math.max(...ys)
  const z = frame
    ? (Math.min((frame.W - 90) / (right - left + side), (frame.H - 64) / (top - bottom + side)) * frame.z) /
      frame.scale
    : detailZoom
  return {
    area,
    cx: (left + right) / 2,
    cy: -(bottom + top) / 2,
    z: Math.max(detailZoom, Math.min(16, z)),
  }
}
