import {
  geography,
  city,
  meters,
  landmarks,
  coords,
  district,
  activity,
  projections,
  number,
  time,
  lastPoint,
  hour,
  placeLabel,
  phones,
} from './release'
import type { Coord, Mode, Point, Review, Phone, Truth } from './types'
export type Camera = { cx: number; cy: number; z: number }
export const initial: Camera = { cx: 390, cy: 210, z: 1 }
export function center(ll: Coord, z: number): Camera {
  const [cx, cy] = meters(ll)
  return { cx, cy, z }
}
export type Hit = { x: number; y: number; id: string; r: number; point?: Point; label: string }
export type Scene = {
  mode: Mode
  now: number
  slot: number
  phone: Phone
  review: Review | null
  truth: Truth
  cell: string | null
}

export function viewport(camera: Camera, W: number, H: number, dark: boolean) {
  const { cx, cy, z } = camera
  const scale = Math.min(W / 5560, H / 5370) * z
  const midX = W / 2
  const screen = ([x, y]: Coord): Coord => [midX + (x - cx) * scale, H / 2 + (y - cy) * scale]
  const project = (ll: Coord) => screen(meters(ll))
  return { W, H, z, scale, screen, project, dark, panX: midX - cx * scale, panY: H / 2 - cy * scale, midX }
}
type Frame = ReturnType<typeof viewport>
const streets: { line: Coord[]; name: string }[] = [],
  geo: Record<string, Path2D> = {}
for (const feature of geography.features) {
  const { kind, name } = feature.properties
  const geometry = feature.geometry
  const poly = geometry.type === 'Polygon'
  const path = (geo[kind] ??= new Path2D())
  for (const points of poly ? geometry.coordinates : [geometry.coordinates]) {
    const line = points.map(meters)
    path.moveTo(...line[0])
    for (let i = 1; i < line.length; i++) path.lineTo(...line[i])
    if (poly) path.closePath()
    else if (name) streets.push({ name, line })
  }
}
export function drawBase(
  base: CanvasRenderingContext2D,
  { W, H, z, screen, project, scale: s, dark, panX, panY }: Frame,
) {
  base.fillStyle = dark ? '#141c26' : '#e9eef4'
  base.fillRect(0, 0, W, H)
  base.save()
  base.translate(panX, panY)
  base.scale(s, s)
  for (const [kind, color] of [
    ['water', dark ? '#0d1117' : '#c1dae9'],
    ['park', dark ? '#18322e' : '#c6e5d7'],
    ['block', dark ? '#1c2633' : '#f9fbfd'],
  ]) {
    base.fillStyle = color
    base.fill(geo[kind])
  }
  for (const [kind, color, width] of [
    ['street', dark ? '#293745' : '#ccd6df', 0.85],
    ['main', dark ? '#405065' : '#b2becd', 1.2],
  ] as const) {
    base.strokeStyle = color
    base.lineWidth = (width / s) * Math.min(3, Math.max(1, z ** 0.47))
    base.stroke(geo[kind])
  }
  base.restore()
  const used: Coord[] = []
  function label(
    text: string,
    x: number,
    y: number,
    size: number,
    angle: number,
    color: string,
    spacing = 1.5,
  ) {
    if (
      s < 0.06 ||
      x < 0 ||
      x > W ||
      y < 10 ||
      y > H - 10 ||
      (angle === 0 && (x < text.length * 3.6 || x > W - text.length * 3.6))
    )
      return
    base.save()
    base.translate(x, y)
    base.rotate(angle)
    base.font = `550 ${size}px -apple-system, system-ui, sans-serif`
    base.textBaseline = 'middle'
    base.textAlign = 'center'
    base.letterSpacing = spacing + 'px'
    base.lineWidth = 3
    base.strokeStyle = dark ? '#141c26cc' : '#e9eef4dd'
    base.strokeText(text, 0, 0)
    base.fillStyle = color
    base.fillText(text, 0, 0)
    base.restore()
  }
  for (const [name, lon, lat] of landmarks.slice(0, 15)) {
    const [x, y] = project([lon, lat])
    if (used.some(([a, b]) => Math.abs(a - x) < 115 && Math.abs(b - y) < 40)) continue
    if (x > -10 && x < W + 10 && y > -10 && y < H + 10) used.push([x, y])
    label(name.toUpperCase(), x, y, Math.min(14, 10 + z), 0, dark ? '#a3afbf' : '#4b5c71', 1.8)
  }
  label('HUDSON RIVER', ...project([-74.014, 40.749]), 11, -1.13, dark ? '#67829d' : '#427291', 3)
  label('EAST RIVER', ...project([-73.9639, 40.743]), 11, -1.08, dark ? '#67829d' : '#427291', 3)
  if (z > 1.55) {
    const names = new Set()
    for (const { name, line } of streets) {
      if (names.has(name)) continue
      const [x, y] = screen(line[0]),
        [a, b] = screen(line.at(-1)!)
      if (
        x < 20 ||
        y < 15 ||
        x > W - 25 ||
        y > H - 25 ||
        Math.hypot(x - a, y - b) < 30 ||
        used.some(([u, v]) => Math.hypot(x - u, y - v) < 90)
      )
        continue
      names.add(name)
      used.push([x, y])
      let angle = Math.atan2(b - y, a - x)
      if (Math.abs(angle) > Math.PI / 2) angle += Math.PI
      label(name, x, y, 10.5, angle, dark ? '#a3afbf' : '#455769', 0.2)
    }
  }
}
export function drawLayer(
  ctx: CanvasRenderingContext2D,
  { W, H, z, scale, project, dark }: Frame,
  { mode, slot, phone, review, truth, now, cell }: Scene,
) {
  const mint = dark ? '#52cbb5' : '#087f72',
    gold = dark ? '#eab85b' : '#986000',
    violet = dark ? '#b69bea' : '#7356b8',
    blue = dark ? '#74baff' : '#245fc1'
  const hits: Hit[] = []
  function circle(x: number, y: number, r: number, fill: string | null, edge: string, width = 1) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill()
    }
    if (edge) {
      ctx.strokeStyle = edge
      ctx.lineWidth = width
      ctx.stroke()
    }
  }
  function badge(text: string, x: number, y: number, color: string) {
    ctx.font = '600 12px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const w = ctx.measureText(text).width + 18
    ctx.fillStyle = dark ? '#161c25f5' : '#fffffff5'
    ctx.strokeStyle = color
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(x - w / 2, y - 12, w, 24, 7)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = color
    ctx.fillText(text, x, y + 0.5)
  }
  function marker(p: Phone, selected: boolean) {
    const current = lastPoint(p, now)
    if (!current || now - current.measured_ms > 45000) return
    const [x, y] = project(coords(current)),
      color = selected ? gold : mint
    const recent = p.points.filter(
      (q) => q.measured_ms <= now && q.measured_ms >= now - (selected ? hour : 20 * 60000),
    )
    ctx.beginPath()
    recent.forEach((q, i) => {
      const loc = project(coords(q))
      if (!i || q.measured_ms - recent[i - 1].measured_ms > 45000) ctx.moveTo(...loc)
      else ctx.lineTo(...loc)
    })
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    if (!selected) {
      ctx.strokeStyle = mint + '53'
      ctx.lineWidth = 4
      ctx.stroke()
    }
    ctx.setLineDash(selected ? [5, 4] : [4, 3])
    ctx.lineWidth = selected ? 2.4 : 1.55
    ctx.strokeStyle = selected ? gold : mint
    ctx.stroke()
    ctx.setLineDash([])
    circle(x, y, selected ? 17 : scale < 0.06 ? 7 : 12, color + '20', color + '55')
    ctx.shadowColor = color
    ctx.shadowBlur = 10
    circle(x, y, selected ? 6.5 : scale < 0.06 ? 3 : 4.7, color, '#ecfff7', 1.25)
    ctx.shadowBlur = 0
    if (selected) badge(p.id, x, y - 29, gold)
    hits.push({
      x,
      y,
      id: p.id,
      r: 15,
      label: p.id + '  ·  ' + time(current.measured_ms, true) + '\nGPS ±' + current.accuracy_m + ' m',
    })
  }

  ctx.clearRect(0, 0, W, H)
  if (mode === 'density' || mode === 'forecast') {
    const observed = mode === 'density'
    const color = observed ? mint : violet
    const rows = observed ? activity[slot] : projections[slot]
    const width = city.cell_size_m * scale

    for (const row of rows) {
      const value = 'device_minutes' in row ? row.device_minutes : row.predicted_device_minutes,
        id = row.cell_id
      if (value === 0 && cell !== id) continue
      const [x, y] = project(city.cells[id])
      const missing = value == null
      ctx.fillStyle = missing ? '#9ea9b42b' : color
      ctx.globalAlpha = missing ? 1 : Math.min(0.94, 0.15 + 0.77 * Math.sqrt(value / 125))
      ctx.fillRect(x - width / 2, y - width / 2, width - 1, width - 1)
      ctx.globalAlpha = 1
      ctx.strokeStyle = cell === id ? (dark ? '#fff' : '#18212e') : missing ? '#58667088' : color + '77'
      ctx.lineWidth = cell === id ? 2 : 0.7
      ctx.strokeRect(x - width / 2, y - width / 2, width - 1, width - 1)
      if (width > 42 || cell === id) {
        ctx.font = 'bold 11px system-ui'
        ctx.textAlign = 'center'
        ctx.fillStyle = dark && value != null && value > 60 ? '#0c1920' : dark ? 'white' : '#18212e'
        ctx.fillText(number(value, 1), x, y + 3)
      }
      hits.push({
        x,
        y,
        id,
        r: width / 2,
        label:
          district(id) +
          ' · ' +
          id +
          '\n' +
          (missing ? 'Brak prognozy' : number(value, 1) + ' urządzeniominut'),
      })
    }
    return hits
  }
  if (mode !== 'device') {
    for (const p of phones) marker(p, false)
    return hits
  }
  const p = phone
  const trace = review ? review.points : p.points
  let prev
  ctx.strokeStyle = gold + 'bb'
  ctx.lineWidth = 2
  ctx.setLineDash([4, 5])
  ctx.beginPath()
  for (const q of trace) {
    const [x, y] = project(coords(q))
    if (!prev || q.measured_ms - prev > 45000) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
    prev = q.measured_ms
  }
  ctx.stroke()
  ctx.setLineDash([])
  if (truth.length) {
    for (const place of truth.filter((q) => q.phone_id === p.id)) {
      const [x, y] = project(coords(place))
      circle(x, y, 9, null, blue, 3)
      badge('truth', x, y + 29, blue)
    }
  }
  for (const v of p.profile.places) {
    const [x, y] = project(coords(v))
    circle(x, y, Math.max(7, 35 * scale), mint + '1f', mint, 1.5)
    badge(placeLabel(p.profile, v.place_id), x, y + 26, mint)
  }
  if (review || z > 6) {
    const points = review ? trace : trace.filter((q) => Math.abs(now - q.measured_ms) <= 150000)
    for (const q of points) {
      const [x, y] = project(coords(q)),
        r = q.accuracy_m * scale
      const active = q === review?.points[review.index]
      circle(x, y, r, active ? gold + '4f' : blue + '22', active ? gold : blue + 'bb')
      circle(x, y, active ? 5 : 3, active ? gold : blue, 'white')
      hits.push({
        x,
        y,
        id: p.id,
        point: q,
        r: 9,
        label: time(q.measured_ms, true) + '\nGPS ±' + q.accuracy_m + ' m',
      })
    }
  }
  if (!review) marker(p, true)
  return hits
}
