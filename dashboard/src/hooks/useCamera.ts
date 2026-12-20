import { useCallback, useEffect, useRef, useState } from 'react'
import { initial, type Camera } from '../lib/map'
import { wheelZoom, zoomAt } from '../lib/zoom'
import { detailZoom } from '../lib/spatial'

export function useCamera() {
  const [camera, update] = useState(initial)
  const wheel = useRef<{ z: number; x: number; y: number; area?: string } | null>(null)
  const frame = useRef(0)
  const fittingUntil = useRef(0)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  function stop() {
    fittingUntil.current = 0
    cancelAnimationFrame(frame.current)
    wheel.current = null
  }
  function setCamera(next: Camera) {
    stop()
    update(next)
  }
  const moveTo = useCallback(
    (target: Camera) => {
      stop()
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return update(target)
      const start = performance.now()
      function step(now: number) {
        const t = Math.max(0, (now - start) / 300)
        if (t >= 1) return update(target)
        const f = 1 - (1 - t) ** 3
        update({
          area: target.area,
          cx: camera.cx + (target.cx - camera.cx) * f,
          cy: camera.cy + (target.cy - camera.cy) * f,
          z: camera.z * (target.z / camera.z) ** f,
        })
        frame.current = requestAnimationFrame(step)
      }
      frame.current = requestAnimationFrame(step)
    },
    [camera],
  )
  function scrollZoom(mode: number, delta: number, x: number, y: number, area?: string, fit?: Camera) {
    if (!delta) return
    if (delta < 0 && performance.now() < fittingUntil.current) return
    const z = wheelZoom(wheel.current?.z ?? camera.z, mode, delta)
    if (fit && delta < 0 && camera.z < detailZoom && z >= detailZoom) {
      moveTo(fit)
      // Let the region settle before another trackpad event interrupts the transition.
      fittingUntil.current = performance.now() + 300
      return
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches)
      return setCamera(zoomAt({ ...camera, area }, z, x, y))
    const running = wheel.current
    wheel.current = { z, x, y, area }
    if (running) return
    cancelAnimationFrame(frame.current)
    let current = camera
    let last = performance.now()
    function step(now: number) {
      const target = wheel.current!
      const remaining = Math.log(target.z / current.z) * Math.exp(-Math.max(0, now - last) / 75)
      last = now
      const done = Math.abs(remaining) < 0.0005
      current = zoomAt(
        { ...current, area: target.area },
        done ? target.z : target.z * Math.exp(-remaining),
        target.x,
        target.y,
      )
      update(current)
      if (done) wheel.current = null
      else frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
  }
  return { camera, setCamera, moveTo, scrollZoom }
}
