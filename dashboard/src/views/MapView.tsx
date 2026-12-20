import { useEffectEvent, useRef, useState, useMemo, useLayoutEffect } from 'react'
import type { Dashboard } from '../hooks/useDashboard'
import {
  drawBase,
  drawLayer,
  viewport,
  initial,
  gpsPoints,
  devices,
  ownerName,
  tripCamera,
  type Hit,
} from '../lib/map'
import type { Coord } from '../lib/types'
import { UserRound, Plus, Minus, Scan, Maximize2, Minimize2, Layers, ArrowDown } from 'lucide-react'
import { Button } from '../components/ui/button'
import { hour, workspace, manifest, categories, period, date, time, number, hours } from '../lib/release'

import { regionPhones, layers, type RegionPhone, type Layer } from '../lib/spatial'
import { Help } from '../components/Help'
import { Dialog, DialogTrigger, DialogContent } from '../components/ui/dialog'
import { Popover } from 'radix-ui'

import { TripMapControls } from './Trips'
import { areaView } from '../lib/zoom'

function reading(p: RegionPhone) {
  return time(p.at, true) + ' · E ' + number(p.x, 1) + ' m · N ' + number(p.y, 1) + ' m'
}

function Canvas({ d, handsets }: { d: Dashboard; handsets?: RegionPhone[] }) {
  const base = useRef<HTMLCanvasElement>(null)
  const layer = useRef<HTMLCanvasElement>(null)
  const hits = useRef<Hit[]>([])
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null)
  const pending = useRef<{ x: number; y: number; timer: number } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; target?: Hit }>()
  function cancelClick() {
    if (pending.current) window.clearTimeout(pending.current.timer)
    pending.current = null
  }
  const [tip, setTip] = useState<Hit | null>(null)
  useLayoutEffect(() => {
    setTip(null)
    setMenu(undefined)
    return cancelClick
  }, [d.slot, d.layer, d.filter, d.data, d.busy, d.detailArea])
  useLayoutEffect(() => {
    if (d.layer === 'gps' || d.phone) {
      setTip(null)
      setMenu(undefined)
    }
  }, [d.now, d.phone, d.layer])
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
    drawBase(ctx, frame, !!handsets || d.layer !== 'regions' || (!!d.phone && d.view === 'map'))
    setTip(null)
    setMenu(undefined)
    d.setHover(undefined)
  }, [frame, ratio, d.layer, d.phone, d.view, !!handsets])
  useLayoutEffect(() => {
    const ctx = layer.current!.getContext('2d')!
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    hits.current = drawLayer(ctx, frame, {
      ...d,
      handsets,
      hover: menu?.target?.id ?? d.hover,
      phone: d.view === 'map' ? d.phone : null,
      truth: d.compare ? d.truth : [],
    })
  }, [frame, ratio, d, handsets, menu])
  useLayoutEffect(() => {
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      layer.current!.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' })
  }, [d.filter, d.phone, !!d.review, d.dark])
  function hit(x: number, y: number) {
    const text = hits.current.find(
      ({ textBox: b }) => b && Math.abs(b.x - x) <= b.w && Math.abs(b.y - y) <= 10,
    )
    if (text) return text
    return hits.current
      .filter((h) => Math.max(Math.abs(h.x - x), Math.abs(h.y - y)) <= h.r)
      .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0]
  }
  function preview(hit: Hit | null) {
    setTip(hit)
    d.setHover(hit?.id)
  }
  function areaAt(cx: number, cy: number) {
    if (!d.canExplore) return
    let best = Infinity,
      area: string | undefined
    for (const cell of d.dist.Cells) {
      const distance = (cell.X - cx) ** 2 + (cell.Y + cy) ** 2
      if (distance < best) {
        best = distance
        area = cell.Area
      }
    }
    return area
  }
  function zoom(x: number, y: number, factor: number, target?: Hit) {
    cancelClick()
    setMenu(undefined)
    const area = d.canExplore && target?.region
    if (area) {
      const fit = areaView(d.dist.Cells, area, workspace.side, frame)
      if (fit) {
        d.moveTo(fit)
        return
      }
    }
    const cx = camera.cx + (x - w / 2) / s,
      cy = camera.cy + (y - h / 2) / s
    d.moveTo({
      cx,
      cy,
      z: Math.max(0.82, Math.min(110, camera.z * factor)),
      area: target?.handset?.area ?? d.detailArea ?? areaAt(cx, cy),
    })
  }
  const wheel = useEffectEvent((e: WheelEvent) => {
    if (!s || e.ctrlKey || drag.current || !e.deltaY || e.shiftKey) return
    const { deltaMode, deltaY, offsetX: x, offsetY: y } = e
    if (camera.z <= 0.82 && deltaY > 0 && d.view !== 'map') return
    e.preventDefault()
    cancelClick()
    setMenu(undefined)
    const units = camera.z / s
    const region = d.canExplore ? hit(x, y)?.region : undefined
    const area = d.canExplore
      ? (region ?? d.detailArea ?? areaAt(camera.cx + (x - w / 2) / s, camera.cy + (y - h / 2) / s))
      : undefined
    const fit =
      area && !d.detailArea && region ? areaView(d.dist.Cells, area, workspace.side, frame) : undefined
    d.scrollZoom(deltaMode, deltaY, (x - frame.midX) * units, (y - h / 2) * units, area, fit)
  })
  useLayoutEffect(() => {
    const canvas = layer.current!
    const onWheel = (e: WheelEvent) => wheel(e)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [])
  function openMenu(x: number, y: number, target?: Hit) {
    cancelClick()
    if (d.playing) d.play()
    preview(null)
    setMenu({ x, y, target })
  }
  function click(x: number, y: number, touch: boolean) {
    const target = hit(x, y)
    const first = pending.current
    cancelClick()
    if (first && Math.hypot(first.x - x, first.y - y) < 14) {
      zoom(x, y, 2, target)
      return
    }
    pending.current = {
      x,
      y,
      timer: window.setTimeout(() => {
        pending.current = null
        if (target?.handset) openMenu(x, y, target)
        else if (target) {
          d.pick(target)
          if (touch) preview(target)
        } else if (d.selected) d.closePanel()
      }, 260),
    }
  }
  const target = menu?.target
  const p = target?.handset
  const bounds = { width: w * ratio, height: h * ratio }
  return (
    <div className="relative min-w-0 flex-1 overflow-hidden">
      <canvas {...bounds} ref={base} aria-hidden className="absolute inset-0 size-full" />
      <canvas
        {...bounds}
        ref={layer}
        tabIndex={0}
        aria-label="Mapa Manhattanu. Strzałki przesuwają. Plus, minus lub dwuklik zmieniają skalę. Shift F10 otwiera menu mapy."
        className="absolute inset-0 size-full touch-none active:cursor-grabbing focus-visible:-outline-offset-2"
        style={{ cursor: tip ? 'pointer' : 'grab' }}
        onContextMenu={(e) => {
          e.preventDefault()
          drag.current = null
          const { offsetX: x, offsetY: y } = e.nativeEvent
          openMenu(x, y, hit(x, y))
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          if (d.playing && hit(e.nativeEvent.offsetX, e.nativeEvent.offsetY)?.handset) d.play()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, cx: camera.cx, cy: camera.cy, moved: false }
          setTip(null)
        }}
        onPointerMove={(e) => {
          const a = drag.current
          if (!a) {
            if (!menu) preview(hit(e.nativeEvent.offsetX, e.nativeEvent.offsetY) ?? null)
            return
          }
          const dx = e.clientX - a.x,
            dy = e.clientY - a.y
          if (!a.moved && Math.abs(dx) + Math.abs(dy) < 4) return
          a.moved = true
          cancelClick()
          const cx = a.cx - dx / s,
            cy = a.cy - dy / s
          setCamera({ ...camera, cx, cy, area: d.detailArea && areaAt(cx, cy) })
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onPointerLeave={() => preview(null)}
        onPointerUp={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          const a = drag.current
          drag.current = null
          if (!a || a.moved || d.busy) return
          e.currentTarget.focus({ preventScroll: true })
          click(e.nativeEvent.offsetX, e.nativeEvent.offsetY, e.pointerType === 'touch')
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            cancelClick()
            preview(null)
          }
          if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
            e.preventDefault()
            openMenu(w / 2, h / 2, hit(w / 2, h / 2))
            return
          }
          const keys: Record<string, Coord> = {
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0],
            ArrowUp: [0, -1],
            ArrowDown: [0, 1],
          }
          if (keys[e.key]) {
            e.preventDefault()
            const [x, y] = keys[e.key]
            const cx = camera.cx + (60 * x) / s,
              cy = camera.cy + (60 * y) / s
            setCamera({ ...camera, cx, cy, area: d.detailArea && areaAt(cx, cy) })
          } else if (['+', '=', '-'].includes(e.key)) zoom(w / 2, h / 2, e.key === '-' ? 1 / 1.5 : 1.5)
        }}
      />
      <div className="panel absolute right-3 top-3 flex flex-col divide-y">
        {(
          [
            ['Powiększ', Plus, () => zoom(w / 2, h / 2, 1.5)],
            ['Pomniejsz', Minus, () => zoom(w / 2, h / 2, 1 / 1.5)],
            ['Wyśrodkuj', Scan, () => d.moveTo(d.tripLines ? tripCamera(d.tripLines) : initial)],
          ] as const
        ).map(([name, Icon, action]) => (
          <Button key={name} title={name} aria-label={name} variant="ghost" size="icon-sm" onClick={action}>
            <Icon />
          </Button>
        ))}
      </div>
      <Popover.Root
        open={!!menu}
        onOpenChange={(open) => {
          if (!open) setMenu(undefined)
        }}
      >
        <Popover.Anchor className="absolute pointer-events-none" style={{ left: menu?.x, top: menu?.y }} />
        <Popover.Portal>
          <Popover.Content
            aria-label="Akcje na mapie"
            className="map-menu panel shadow-panel z-40"
            sideOffset={8}
            collisionPadding={8}
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              layer.current?.focus({ preventScroll: true })
            }}
          >
            {menu && (
              <>
                <div className="px-2 py-1 border-b mb-1">
                  <div className="between">
                    <strong>{p ? ownerName(p) : (target?.label ?? 'Mapa')}</strong>
                    <Popover.Close aria-label="Zamknij menu mapy" className="info">
                      ×
                    </Popover.Close>
                  </div>
                  {p && (
                    <div className="subtle text-xs">
                      {target!.label} · {p.device.id}
                      <br />
                      {reading(p)}
                    </div>
                  )}
                </div>
                {p && (
                  <button
                    onClick={() => {
                      setMenu(undefined)
                      d.selectPhone(p.device)
                    }}
                  >
                    Otwórz profil
                  </button>
                )}
                {target && (target.region || target.cluster) && (
                  <button
                    onClick={() => {
                      setMenu(undefined)
                      d.pick(target)
                    }}
                  >
                    Pokaż szczegóły
                  </button>
                )}
                {target?.place && (
                  <button
                    onClick={() => {
                      setMenu(undefined)
                      d.pick(target)
                    }}
                  >
                    Filtruj do miejsca
                  </button>
                )}
                <button onClick={() => zoom(menu.x, menu.y, 2, target)}>
                  {target?.region && d.canExplore ? 'Pokaż telefony w rejonie' : 'Przybliż tutaj'}
                </button>
                <button
                  onClick={() => {
                    setMenu(undefined)
                    d.moveTo(initial)
                  }}
                >
                  Pokaż całą mapę
                </button>
              </>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {d.loadingTracks && (
        <span className="panel absolute left-3 top-3 p-2" role="status">
          Wczytywanie GPS…
        </span>
      )}
      {tip && !menu && !tip.region && !tip.cluster && !d.playing && (
        <span
          className="panel pointer-events-none absolute max-w-[min(250px,95%)] text-xs whitespace-pre-wrap p-2"
          style={{
            left: Math.max(4, Math.min(w - 254, tip.x + 12)),
            top: tip.y < 85 ? tip.y + 14 : tip.y - 80,
          }}
        >
          {tip.handset && (
            <>
              <strong>{ownerName(tip.handset)}</strong>
              <br />
            </>
          )}
          {tip.label}
          {tip.handset && (
            <>
              <br />
              {reading(tip.handset)}
            </>
          )}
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
          className="rounded text-center bg-background/85 px-1 leading-6 hover:underline"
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

type Props = { d: Dashboard }
function spatialTime(d: Dashboard) {
  return d.restricted ? date(hours[d.lo]) + ' – ' + date(hours[d.hi]) : date(d.now) + ' · ' + period(d.slot)
}
function spatialHelp(d: Dashboard) {
  if (d.deviceGroup)
    return 'Telefonogodziny w wybranym okresie. Obserwacje z połączonych rejonów nie mają wspólnej lokalizacji i są pomijane na mapie.'
  if (d.restricted)
    return 'Jedna osoba jest liczona raz w rejonie w całym okresie. Może wystąpić w kilku rejonach. Nie sumuj wierszy. Brak danych i wynik ukryty wyglądają tak samo.'
  if (d.layer === 'clusters')
    return (
      'Skupiska w tej godzinie · ' +
      d.dist.Clusters.length +
      '. Sąsiednie zajęte pola 250 × 250 m tworzą jedno skupisko, również po przekątnej. Może ono obejmować kilka rejonów. Koło wskazuje środek ważony liczbą telefonów.'
    )
  if (d.layer === 'cells')
    return 'Pole 250 × 250 m według ostatniego pomiaru w godzinie. Liczymy telefony z widocznych klas. Kolor wskazuje najliczniejszą klasę przemieszczenia netto.'
  if (d.layer === 'gps')
    return 'Punkty pokazują chwilę odtwarzania. Interpolacja lub ostatnia pozycja obejmuje maksymalnie 45 sekund. Kolor opisuje odległość między skrajnymi pomiarami w godzinie.'
  if (d.detailArea)
    return 'Jedna kropka oznacza ostatni pomiar telefonu w tej godzinie. Fiolet wyróżnia wybrany rejon. Gdy punkty się pokrywają, linia łączy odsuniętą kropkę z miejscem pomiaru. Szare punkty pochodzą z innych rejonów. E i N to metry na wschód i północ od początku siatki. Kliknij punkt, by odczytać szczegóły. Lista zawiera też telefony poza kadrem.'
  return (
    'Kliknij rejon, aby otworzyć szczegóły. Dwuklik przybliża, prawy przycisk otwiera menu. ' +
    (d.canExplore ? 'Przybliżenie pokazuje telefony symulacji i ich ostatnie pomiary w godzinie. ' : '') +
    'Telefon przypisujemy do pola ostatniego pomiaru w godzinie. Najbliższy punkt orientacyjny wyznacza przybliżony rejon. Wielkość koła wskazuje liczbę telefonów. Wykaz zawiera wszystkie wartości.'
  )
}
export function Ranking({ d }: Props) {
  const name = layers[d.layer]
  return (
    <section className="rank flex flex-col min-w-0">
      <h2 className="between">
        {name} · {d.rows.length}
        <span className="ml-auto subtle text-xs flex items-center">
          {d.deviceGroup ? 'Telefonogodz.' : d.restricted ? 'Osoby' : 'Telefony'} <ArrowDown size={13} />
        </span>
        <Help name="ranking">{spatialHelp(d)} Kolejność malejąca.</Help>
      </h2>
      <div className="ranking overflow-auto flex-1" aria-label="Ranking">
        {d.rows.map(({ id, name, count, cluster }, i) => (
          <button
            key={id}
            aria-pressed={d.selected?.id === id}
            data-hover={d.hover === id}
            onFocus={() => d.setHover(id)}
            onBlur={() => d.setHover(undefined)}
            onMouseEnter={() => d.setHover(id)}
            onMouseLeave={() => d.setHover(undefined)}
            onClick={(e) => {
              e.currentTarget.focus({ preventScroll: true })
              d.choose(id)
            }}
          >
            <span className="subtle">{i + 1}</span>
            <span>
              {name}
              {cluster?.Area && <small className="block subtle">≈ {cluster.Area}</small>}
            </span>
            <span className="bg-muted h-1.5">
              <span
                className="block h-full"
                style={{
                  width: (100 * count) / Math.max(1, d.rows[0].count) + '%',
                  background: 'var(--geo)',
                }}
              />
            </span>
            <b className="text-right">{number(count)}</b>
          </button>
        ))}
        {!d.rows.length && (
          <p className="subtle p-4">Brak danych lub wynik ukryty. Zmień zakres albo usuń filtr.</p>
        )}
      </div>
      {d.rows.length > 7 && (
        <div className="subtle text-xs px-3 py-1 border-t">Przewiń listę · {d.rows.length} pozycji</div>
      )}
    </section>
  )
}

function GPSList({ d }: Props) {
  const points = gpsPoints(d)
  if (!points.length) return <p>{d.loadingTracks ? 'Wczytywanie…' : 'Brak pozycji w tej chwili.'}</p>
  return (
    <table className="w-full text-left">
      <caption className="subtle">
        Położenie względem początku siatki w metrach · ruch netto w godzinie
      </caption>
      <thead>
        <tr>
          <th>Źródło i ruch</th>
          <th>Wschód</th>
          <th>Północ</th>
        </tr>
      </thead>
      <tbody>
        {points.map((p) => (
          <tr key={p.id} className="border-t">
            <td className="py-1">
              {devices.get(p.id)?.owner.firstName} {devices.get(p.id)?.owner.lastName} · {p.id}
              <br />
              {p.label}
            </td>
            <td>{number(p.x)}</td>
            <td>{number(p.y)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
function PhoneRows({ d, handsets }: Props & { handsets: RegionPhone[] }) {
  const local = useMemo(
    () =>
      handsets
        .filter((p) => p.area === d.detailArea)
        .sort((a, b) => ownerName(a).localeCompare(ownerName(b), 'pl')),
    [handsets, d.detailArea],
  )
  const total = d.dist.Areas[d.detailArea!] ?? 0
  return (
    <section className="rank flex flex-col min-w-0">
      <h2 className="between">
        <span>
          {d.detailArea} · {total}
        </span>
        <Help name="telefony w rejonie">{spatialHelp(d)}</Help>
      </h2>
      <div className="between subtle text-xs px-4 py-1 border-b">
        <span>Osoba · telefon</span>
        <span>Ostatni pomiar</span>
      </div>
      <div className="ranking phone-rows overflow-auto flex-1" aria-label="Telefony w rejonie">
        {local.map((p) => (
          <div className="flex items-center" key={p.device.id}>
            <button
              className="min-w-0 flex-1"
              aria-label={'Pokaż na mapie · ' + ownerName(p) + ' · ' + p.device.id + ' · ' + reading(p)}
              data-hover={d.hover === p.device.id}
              onMouseEnter={() => d.setHover(p.device.id)}
              onMouseLeave={() => d.setHover(undefined)}
              onFocus={() => d.setHover(p.device.id)}
              onBlur={() => d.setHover(undefined)}
              title={'Pokaż na mapie · ' + reading(p)}
              onClick={() => d.moveTo({ area: p.area, cx: p.x, cy: -p.y, z: Math.max(d.camera.z, 18) })}
            >
              <span>
                {ownerName(p)} <small className="subtle">{p.device.id}</small>
              </span>
              <span className="subtle text-xs">{time(p.at, true)}</span>
            </button>
            <Button
              size="icon-xs"
              variant="ghost"
              title="Otwórz profil"
              aria-label={'Otwórz profil · ' + ownerName(p) + ' · ' + p.device.id}
              onClick={() => d.selectPhone(p.device)}
            >
              <UserRound />
            </Button>
          </div>
        ))}
        {!d.loadingTracks && (!local.length || local.length < total) && (
          <p className="p-3 subtle">
            Dostępne pozycje · {local.length} z {total}
          </p>
        )}
      </div>
      <button className="jump text-xs px-4 py-2 border-t" onClick={() => d.moveTo(initial)}>
        Wróć do rejonów
      </button>
    </section>
  )
}

export function MapView({ d }: Props) {
  const handsets = useMemo(
    () =>
      d.detailArea && !d.loadingTracks && !d.busy && !d.error
        ? regionPhones(d.dist.Cells, d.tracks, devices, hours[d.slot], hours[d.slot] + hour)
        : undefined,
    [d.detailArea, d.loadingTracks, d.busy, d.error, d.dist, d.tracks, d.slot],
  )
  if (d.phone && d.view === 'map')
    return (
      <div className="flex flex-col flex-1 min-h-[360px]">
        <TripMapControls d={d} />
        <h2 className="between py-1">
          GPS telefonu · {d.phone.id} ·{' '}
          {d.tripFilter ? 'wybrany zakres' : date(d.now) + ' ' + time(d.now, true)}
          <Help name="trasę GPS">
            Linia łączy pomiary odległe o maksymalnie 45 s. Okręgi oznaczają dokładność w metrach. Szczegóły
            próbek są w inspektorze.
          </Help>
        </h2>
        <Canvas d={d} />
      </div>
    )
  const group = d.view === 'groups'
  const full = d.view === 'map' || (group && d.query.has('full'))
  const gps = d.layer === 'gps' && !d.phone
  return (
    <section className={'spatial' + (full ? ' full' : '') + (gps ? ' single' : '')}>
      <div className="map-side">
        <div className="map-tools">
          {group ? (
            <b>Rejony · {d.groups.active?.name}</b>
          ) : (
            <div className="segments" role="group" aria-label="Warstwy mapy">
              {(Object.keys(layers) as Layer[]).map(
                (k) =>
                  (k === 'gps' ? !!manifest && !d.phone : k !== 'cells' || !manifest) && (
                    <button
                      key={k}
                      disabled={d.restricted && k !== 'regions'}
                      aria-pressed={d.layer === k}
                      onClick={() => d.changeLayer(k)}
                    >
                      {layers[k]}
                    </button>
                  ),
              )}
            </div>
          )}
          {gps && (
            <Dialog
              onOpenChange={(open) => {
                if (open && d.playing) d.play()
              }}
            >
              <DialogTrigger className="jump">Lista GPS</DialogTrigger>
              <DialogContent title={'GPS · ' + date(d.now) + ' · ' + time(d.now, true)}>
                <GPSList d={d} />
              </DialogContent>
            </Dialog>
          )}
          {manifest && !d.restricted && (
            <Popover.Root>
              <Popover.Trigger
                className="inline-flex items-center gap-1"
                title="Nakładki"
                aria-label="Nakładki"
              >
                <Layers size={15} />
                <span>Nakładki{d.flows || d.poi ? ' · ' + (+d.flows + +d.poi) : ''}</span>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  aria-label="Nakładki mapy"
                  className="panel shadow-panel z-40 p-3 space-y-2"
                  collisionPadding={8}
                >
                  <label className="block">
                    <input type="checkbox" checked={d.flows} onChange={(e) => d.setFlows(e.target.checked)} />{' '}
                    Przepływy · do 4 w godzinie
                  </label>
                  <label className="block">
                    <input type="checkbox" checked={d.poi} onChange={(e) => d.setPoi(e.target.checked)} />{' '}
                    Miejsca OSM · do 8 w okresie
                  </label>
                  <p className="subtle">
                    Jaśniejszy koniec łuku wskazuje cel.
                    <br />
                    Kwadrat oznacza miejsce. Kliknięcie filtruje.
                  </p>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          )}
          {!d.phone && (
            <button
              className="jump ml-auto"
              aria-label={full ? 'Wróć do przeglądu' : 'Powiększ mapę'}
              onClick={() => (group ? d.update({ full: !full }) : d.navigate(full ? 'overview' : 'map'))}
            >
              {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              <span>{full ? 'Przegląd' : 'Powiększ'}</span>
            </button>
          )}
          <Help name="dane na mapie">{spatialHelp(d)}</Help>
        </div>
        <Canvas d={d} handsets={handsets} />
        <div className="map-key">
          {!d.restricted && d.flows && <span>Do 4 przepływów · jaśniej przy celu</span>}
          {!d.restricted && d.poi && <span>□ Miejsca OSM · do 8</span>}
          <span>
            {d.deviceGroup
              ? 'Telefonogodziny w rejonie · cały okres'
              : d.restricted
                ? 'Unikalne osoby w rejonie · cały wybrany okres'
                : gps
                  ? 'GPS · ' + time(d.now, true) + ' · kolor wg netto w godzinie'
                  : d.layer === 'clusters'
                    ? 'Telefony · sąsiadujące pola 250 × 250 m'
                    : d.layer === 'cells'
                      ? 'Telefony · dominująca klasa netto'
                      : 'Telefony · ostatni pomiar w godzinie'}
          </span>
          {d.deviceGroup ? (
            'Bez połączonych rejonów'
          ) : d.restricted ? (
            'Osoba może wystąpić w kilku rejonach.'
          ) : gps ? (
            '● Pomiar   ■ Ostatnia pozycja   ○ Interpolacja'
          ) : d.detailArea ? (
            <span>
              <i style={{ background: 'var(--geo)' }} /> {d.detailArea} · szare punkty poza rejonem
            </span>
          ) : d.canExplore ? (
            'Dwuklik lub przewijanie · pokaż telefony'
          ) : (
            'Wielkość koła · liczba telefonów'
          )}
          {(gps || d.layer === 'cells') &&
            Object.values(categories).map((c) => (
              <span key={c.label}>
                <i style={{ background: c.color }} /> {c.label}
              </span>
            ))}
        </div>
      </div>
      {handsets ? <PhoneRows d={d} handsets={handsets} /> : !gps && <Ranking d={d} />}
    </section>
  )
}

export function SpatialDetail({ d }: Props) {
  const { name, count, cluster } = d.selected!
  const next = cluster ? { ...d.filter, cells: cluster.Cells } : { ...d.filter, region: name }
  return (
    <section className="section">
      <h2 className="between">
        {name}
        <Help name={layers[d.layer].toLowerCase()}>{spatialHelp(d)}</Help>
      </h2>
      <p className="subtle">{spatialTime(d)} · Nowy Jork</p>
      <p>
        <strong className="text-2xl">{number(count)}</strong>{' '}
        {d.deviceGroup ? 'telefonogodzin' : d.restricted ? 'unikalnych osób w okresie' : 'tel. w godzinie'}
      </p>
      {cluster && (
        <p>
          ≈ {cluster.Area} · {cluster.Cells.length} pól · {number(cluster.Density, 1)} tel./km² zajętych pól
        </p>
      )}
      <p className="subtle">{spatialHelp(d)}</p>
      {d.canExplore && !cluster && (
        <button
          className="action"
          onClick={() => {
            const fit = areaView(d.dist.Cells, name, workspace.side)
            if (fit) {
              d.closePanel()
              d.moveTo(fit)
            }
          }}
        >
          Pokaż telefony w rejonie
        </button>
      )}
      {cluster && cluster.Cells.length > 256 ? (
        <p>Filtr obsługuje maksymalnie 256 pól.</p>
      ) : (
        !d.phone &&
        d.view !== 'groups' && (
          <button className="action" onClick={() => d.focus(next, cluster)}>
            Filtruj do {cluster ? 'wybranych pól' : name}
          </button>
        )
      )}
      {d.groups.active && d.groups.semantic && (
        <button
          className="action"
          onClick={() => d.update({ part: 'stops', district: name, selected: undefined, full: undefined })}
        >
          Postoje w rejonie
        </button>
      )}
      {!cluster && d.view !== 'groups' && d.view !== 'places' && (
        <button className="action" onClick={() => d.navigate('places')}>
          Otwórz lokalizację
        </button>
      )}
    </section>
  )
}
