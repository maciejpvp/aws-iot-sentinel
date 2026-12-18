import { useEffect, useRef, useState } from 'react'
import { initial, type Camera } from '../lib/map'

export function useCamera() {
  const [camera, update] = useState(initial)
  const frame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  function setCamera(next: Camera) {
    cancelAnimationFrame(frame.current)
    update(next)
  }
  function moveTo(target: Camera) {
    cancelAnimationFrame(frame.current)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return update(target)
    const start = performance.now()
    function step(now: number) {
      const t = Math.max(0, (now - start) / 300)
      if (t >= 1) return update(target)
      const f = 1 - (1 - t) ** 3
      update({
        cx: camera.cx + (target.cx - camera.cx) * f,
        cy: camera.cy + (target.cy - camera.cy) * f,
        z: camera.z * (target.z / camera.z) ** f,
      })
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
  }
  return { camera, setCamera, moveTo }
}
