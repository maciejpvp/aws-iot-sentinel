import { useRef, useState, useMemo, useLayoutEffect } from 'react'
import type { Dashboard } from '../hooks/useDashboard'
import { drawBase, drawLayer, viewport, type Hit } from '../lib/map'
import type { Coord } from '../lib/types'
import { manifest } from '../lib/release'

export function MapView({ d }: { d: Dashboard }) {
  const base = useRef<HTMLCanvasElement>(null)
  const layer = useRef<HTMLCanvasElement>(null)
  const hits = useRef<Hit[]>([])
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null)
  const [tip, setTip] = useState<Hit | null>(null)
  useLayoutEffect(() => setTip(null), [d.now, d.mode])
  const [[w, h], size] = useState<Coord>([1, 1])
  const { camera, setCamera, dark } = d
  const frame = useMemo(() => viewport(camera, w, h, dark), [camera, w, h, dark])
  const s = frame.scale
  const unit = [1000, 500, 250, 100, 50, 25, 10, 5].find((n) => n * s <= 96) ?? 5
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      size([entry.contentRect.width, entry.contentRect.height]),
    )
    observer.observe(base.current!.parentElement!)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const ctx = base.current!.getContext('2d')!
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    drawBase(ctx, frame)
    setTip(null)
  }, [frame, ratio])
  useLayoutEffect(() => {
    const ctx = layer.current!.getContext('2d')!
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    hits.current = drawLayer(ctx, frame, { ...d, truth: d.compare ? d.truth : [] })
  }, [frame, ratio, d])
  useLayoutEffect(() => {
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      layer.current!.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' })
  }, [d.mode, d.phone, d.cell, !!d.review, d.dark])
  function hit(x: number, y: number) {
    return hits.current
      .filter((h) => Math.max(Math.abs(h.x - x), Math.abs(h.y - y)) <= h.r)
      .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0]
  }
  const bounds = { width: w * ratio, height: h * ratio }
  return (
    <div className="relative min-w-0 flex-1 overflow-hidden">
      <canvas {...bounds} ref={base} aria-hidden className="absolute inset-0 size-full" />
      <canvas
        {...bounds}
        ref={layer}
        tabIndex={0}
        aria-label="Mapa Manhattanu. Przesuń strzałkami. Powiększ lub pomniejsz klawiszami plus i minus."
        className="absolute inset-0 size-full touch-none cursor-grab active:cursor-grabbing focus-visible:-outline-offset-2"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, cx: camera.cx, cy: camera.cy, moved: false }
          setTip(null)
        }}
        onPointerMove={(e) => {
          const a = drag.current
          if (!a) {
            setTip(hit(e.nativeEvent.offsetX, e.nativeEvent.offsetY) ?? null)
            return
          }
          const dx = e.clientX - a.x,
            dy = e.clientY - a.y
          if (!a.moved && Math.abs(dx) + Math.abs(dy) < 4) return
          a.moved = true
          setCamera({ ...camera, cx: a.cx - dx / s, cy: a.cy - dy / s })
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onPointerLeave={() => setTip(null)}
        onPointerUp={(e) => {
          const a = drag.current
          drag.current = null
          if (!a || a.moved) return
          const target = hit(e.nativeEvent.offsetX, e.nativeEvent.offsetY)
          if (target) d.pick(target)
        }}
        onWheel={(e) => {
          const z = Math.max(0.82, Math.min(110, camera.z * (e.deltaY < 0 ? 1.28 : 1 / 1.28)))
          const delta = (1 - camera.z / z) / s
          setCamera({
            cx: camera.cx + (e.nativeEvent.offsetX - frame.midX) * delta,
            cy: camera.cy + (e.nativeEvent.offsetY - h / 2) * delta,
            z,
          })
        }}
        onKeyDown={(e) => {
          const keys: Record<string, Coord> = {
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0],
            ArrowUp: [0, -1],
            ArrowDown: [0, 1],
          }
          if (keys[e.key]) {
            e.preventDefault()
            const [x, y] = keys[e.key]
            setCamera({ ...camera, cx: camera.cx + (60 * x) / s, cy: camera.cy + (60 * y) / s })
          } else if (['+', '=', '-'].includes(e.key)) d.zoom(e.key === '-' ? 1 / 1.5 : 1.5)
        }}
      />
      {tip && !d.playing && (
        <span
          className="panel pointer-events-none absolute max-w-[95%] whitespace-pre-wrap p-2"
          style={{ left: Math.max(4, Math.min(w - 184, tip.x + 12)), top: Math.max(4, tip.y - 56) }}
        >
          {tip.label}
        </span>
      )}
      <div className="absolute bottom-1.5 right-2 flex items-end gap-1 max-sm:flex-col sm:items-center sm:gap-3 text-[10px] text-muted-foreground">
        <span
          className="border-x border-b border-current text-center whitespace-nowrap"
          style={{ width: unit * s }}
        >
          {unit} m
        </span>
        <a
          className="rounded text-center bg-background/85 px-1 hover:underline"
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener"
        >
          {manifest.attribution}
        </a>
      </div>
    </div>
  )
}
