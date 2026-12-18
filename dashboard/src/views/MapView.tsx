import { useRef, useState, useMemo, useLayoutEffect } from 'react'
import type { Dashboard } from '../hooks/useDashboard'
import { drawBase, drawLayer, viewport, type Hit } from '../lib/map'
import type { Coord } from '../lib/types'
import { Plus, Minus, Scan } from 'lucide-react'
import { Button } from '../components/ui/button'
import { initial } from '../lib/map'
import { manifest, categories, period, workspace } from '../lib/release'

export function MapView({ d }: { d: Dashboard }) {
  const base = useRef<HTMLCanvasElement>(null)
  const layer = useRef<HTMLCanvasElement>(null)
  const hits = useRef<Hit[]>([])
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null)
  const [tip, setTip] = useState<Hit | null>(null)
  useLayoutEffect(() => setTip(null), [d.now, d.filter, d.data])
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
  }, [d.filter, d.phone, !!d.review, d.dark])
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
          if (drag.current || !s) return
          const { deltaMode, deltaY, offsetX, offsetY } = e.nativeEvent
          const units = camera.z / s
          d.scrollZoom(deltaMode, deltaY, (offsetX - frame.midX) * units, (offsetY - h / 2) * units)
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
      <div className="panel absolute left-3 top-3 flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[11px] max-w-[80%]">
        {d.restricted ? (
          <span className="inline-flex items-center gap-2">
            <i className="rounded-full bg-primary" />
            Osoby w rejonie · wybrany okres · ≥ {workspace.minimum}
          </span>
        ) : (
          <b>{period(d.slot)}</b>
        )}
        {d.restricted ? null : d.phone ? (
          <span>{d.phone.id} · GPS z okresu</span>
        ) : (
          <>
            <span>{manifest ? 'GPS w chwili · kolor wg netto w godzinie' : 'Telefony w polu · kolor dominującej klasy netto'}</span>
            {Object.entries(categories).map(([k, item]) => (
              <button
                key={k}
                className="inline-flex items-center gap-1"
                onClick={() => d.focus({ ...d.filter, movement: k })}
              >
                <i style={{ background: item.color }} />
                {item.label}
              </button>
            ))}
          </>
        )}
      </div>
      <div className="panel absolute right-3 top-3 flex flex-col divide-y">
        {(
          [
            ['Powiększ', Plus, () => d.zoom(1.5)],
            ['Pomniejsz', Minus, () => d.zoom(1 / 1.5)],
            ['Wyśrodkuj', Scan, () => d.moveTo(initial)],
          ] as const
        ).map(([name, Icon, action]) => (
          <Button key={name} title={name} aria-label={name} variant="ghost" size="icon-sm" onClick={action}>
            <Icon />
          </Button>
        ))}
      </div>
      {d.restricted && (
        <div className="panel absolute left-3 bottom-8 p-3">
          {Object.keys(d.data.Regions).length
            ? 'Wielkość punktu oznacza liczbę osób w rejonie'
            : `Brak rejonów z co najmniej ${workspace.minimum} osobami. Poszerz okres lub usuń filtr.`}
        </div>
      )}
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
          {manifest?.attribution ?? '© OpenStreetMap contributors'}
        </a>
      </div>
    </div>
  )
}
