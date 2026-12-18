import type { Camera } from './map'

export function wheelZoom(z: number, mode: number, delta: number) {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? 120 : 1)
  const step = Math.max(-120, Math.min(120, pixels))
  return Math.max(0.82, Math.min(110, z * Math.exp(-step / 1100)))
}

// Cursor offset in map units at zoom 1.
export function zoomAt(camera: Camera, z: number, x: number, y: number): Camera {
  const shift = 1 / camera.z - 1 / z
  return { cx: camera.cx + x * shift, cy: camera.cy + y * shift, z }
}
