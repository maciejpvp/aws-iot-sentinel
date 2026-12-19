import { placeName } from './places'
import {
  geography,
  meters,
  landmarks,
  coords,
  time,
  categories,
  manifest,
  places,
  type Filter,
  type Analysis,
  type Cluster,
} from './release'
import { lowerBound } from './selection'
import { streetAnchor, streetLabels } from './streetLabels'
import { position, type Tracks } from './playback'
import type { Coord, Point, Review, Phone, Truth } from './types'
export type Camera = { cx: number; cy: number; z: number }
export const initial: Camera = { cx: 390, cy: 210, z: 1 }
export function center(ll: Coord, z: number): Camera {
  const [cx, cy] = meters(ll)
  return { cx, cy, z }
}
export type Hit = {
  x: number
  y: number
  id: string
  region?: string
  place?: string
  cluster?: Cluster
  r: number
  point?: Point
  label: string
}
export type Scene = {
  restricted: boolean
  dist: Analysis['Distribution'][number]
  tracks: Tracks
  filter: Filter
  data: Analysis
  now: number
  slot: number
  phone: Phone | null
  review: Review | null
  truth: Truth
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
const streets: ReturnType<typeof streetAnchor>[] = [],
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
    else if (name) streets.push(streetAnchor(name, line[0], line.at(-1)!))
  }
}
const regions = landmarks.slice(0, 15).map(([name, lon, lat]) => ({ name, point: meters([lon, lat]) }))
const labels = streetLabels(streets, regions.map((region) => region.point))

export function drawBase(
  base: CanvasRenderingContext2D,
  { W, H, z, screen, project, scale: s, dark, panX, panY }: Frame,
) {
  base.fillStyle = dark ? '#161c22' : '#e9eef4'
  base.fillRect(0, 0, W, H)
  base.save()
  base.translate(panX, panY)
  base.scale(s, s)
  for (const [kind, color] of [
    ['water', dark ? '#0d1117' : '#c1dae9'],
    ['park', dark ? '#18322e' : '#c6e5d7'],
    ['block', dark ? '#1c2329' : '#f9fbfd'],
  ]) {
    base.fillStyle = color
    if (geo[kind]) base.fill(geo[kind])
  }
  for (const [kind, color, width] of [
    ['street', dark ? '#303840' : '#ccd6df', 0.85],
    ['main', dark ? '#444e57' : '#b2becd', 1.2],
  ] as const) {
    base.strokeStyle = color
    base.lineWidth = (width / s) * Math.min(3, Math.max(1, z ** 0.47))
    if (geo[kind]) base.stroke(geo[kind])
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
    opacity = 1,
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
    base.globalAlpha = opacity
    base.translate(x, y)
    base.rotate(angle)
    base.font = `550 ${size}px -apple-system, system-ui, sans-serif`
    base.textBaseline = 'middle'
    base.textAlign = 'center'
    base.letterSpacing = spacing + 'px'
    base.lineWidth = 3
    base.strokeStyle = dark ? '#161c22cc' : '#e9eef4dd'
    base.strokeText(text, 0, 0)
    base.fillStyle = color
    base.fillText(text, 0, 0)
    base.restore()
  }
  for (const { name, point } of regions) {
    if (used.some(([a, b]) => Math.abs(a - point[0]) * s < 115 && Math.abs(b - point[1]) * s < 40))
      continue
    used.push(point)
    const [x, y] = screen(point)
    label(name.toUpperCase(), x, y, Math.min(14, 10 + z), 0, dark ? '#a3afbf' : '#4b5c71', 1.8)
  }
  label('HUDSON RIVER', ...project([-74.014, 40.749]), 11, -1.13, dark ? '#67829d' : '#427291', 3)
  label('EAST RIVER', ...project([-73.9639, 40.743]), 11, -1.08, dark ? '#67829d' : '#427291', 3)
  if (z > 1.55) {
    for (const { name, x: mx, y: my, angle, minScale } of labels) {
      if (minScale >= s) break
      const [x, y] = screen([mx, my])
      const opacity = Math.min(1, (s / minScale - 1) * 8, (z / 1.55 - 1) * 8)
      label(name, x, y, 10.5, angle, dark ? '#a3afbf' : '#455769', 0.2, opacity)
    }
  }
}
const trajectories = new WeakMap<Point[], Path2D>()
export function drawLayer(
  ctx: CanvasRenderingContext2D,
  { W, H, z, scale, project, screen, dark, panX, panY }: Frame,
  { dist, phone, review, truth, now, tracks, filter, data, restricted }: Scene,
) {
  const mint = dark ? '#52cbb5' : '#087f72',
    gold = dark ? '#eab85b' : '#986000',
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
  ctx.clearRect(0, 0, W, H)
  if (!phone) {
    const anchor = (name: string) => {
      const [, lon, lat] = landmarks.find((r) => r[0] === name)!
      return project([lon, lat])
    }
    function dot(x: number, y: number, n: number, color: string, actual: boolean) {
      const r = Math.min(20, 3.2 * Math.sqrt(n)),
        radius = r * 3.5
      const haze = ctx.createRadialGradient(x, y, 0, x, y, radius)
      haze.addColorStop(0, color + '77')
      haze.addColorStop(1, color + '00')
      ctx.fillStyle = haze
      ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius)
      circle(x, y, r, color, actual ? color : dark ? '#dce4ef' : '#394459', 1.3)
      return r
    }
    if (restricted) {
      for (const [region, count] of Object.entries(data.Regions)) {
        const [x, y] = anchor(region)
        const r = dot(x, y, count, mint, true)
        hits.push({ x, y, r, id: region, region, label: region + ' · ' + count + ' osób w wybranym okresie' })
      }
      return hits
    }
    for (const f of dist.Flows.slice(0, 4)) {
      const [x, y] = anchor(f.From),
        [u, v] = anchor(f.To)
      const color = categories[f.Movement].color
      const gradient = ctx.createLinearGradient(x, y, u, v)
      gradient.addColorStop(0, color + '13')
      gradient.addColorStop(1, color + '99')
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo((x + u) / 2 + (y - v) * 0.18, (y + v) / 2 + (u - x) * 0.18, u, v)
      ctx.lineWidth = Math.min(7, f.Count * 0.85)
      ctx.strokeStyle = gradient
      ctx.stroke()
    }
    const dots: {
      x: number
      y: number
      n: number
      color: string
      actual: boolean
      lastKnown?: boolean
      c: Cluster
    }[] = []
    for (const c of dist.Cells) {
      if (!manifest) {
        const kind = Object.keys(c.Counts).sort((a, b) => c.Counts[b] - c.Counts[a])[0]
        const [x, y] = screen([c.X, -c.Y])
        dots.push({ x, y, n: c.Total, color: categories[kind].color, actual: true, c })
      }
      for (const id of c.Members ?? []) {
        const q = position(tracks[id] ?? [], now)
        if (!q) continue
        const [x, y] = screen([q.x, -q.y])
        const color = categories[dist.Movement[id]].color
        dots.push({ x, y, n: 1, color, actual: q.actual, lastKnown: q.lastKnown, c })
      }
    }
    for (const { x, y, n, color, actual, lastKnown, c } of dots) {
      const r = dot(x, y, n, color, actual)
      hits.push({
        x,
        y,
        r: Math.max(9, r),
        id: c.Cells.join(),
        cluster: c,
        label:
          n +
          ' tel. · ' +
          (!manifest ? (c.Area ? '≈ ' + c.Area : 'agregat') : actual ? 'GPS' : lastKnown ? 'ostatni GPS' : 'interpolacja') +
          ' · wybierz pola końca godziny',
      })
    }
    const ids = filter.place
      ? [filter.place]
      : z > 2
        ? Object.keys(data.Visits)
            .sort((a, b) => data.Visits[b] - data.Visits[a])
            .slice(0, 8)
        : []
    for (const id of ids) {
      const p = places[id]
      if (!p) continue
      const [x, y] = project([p.Lon, p.Lat])
      ctx.strokeStyle = dark ? '#dce4ef' : '#394459'
      ctx.strokeRect(x - 4, y - 4, 8, 8)
      if (filter.place) badge(p.Name, x, y - 22, dark ? '#e4edf7' : '#283646')
      hits.push({ x, y, r: 9, id, place: id, label: p.Name + ' · ' + p.Kind })
    }
    return hits
  }
  const p = phone
  const trace = review ? review.points : p.points
  let path = trajectories.get(trace)
  if (!path) {
    path = new Path2D()
    let prev = 0
    for (const q of trace) {
      const loc = meters(coords(q))
      if (!prev || q.measured_ms - prev > 45000) path.moveTo(...loc)
      else path.lineTo(...loc)
      prev = q.measured_ms
    }
    trajectories.set(trace, path)
  }
  ctx.save()
  ctx.translate(panX, panY)
  ctx.scale(scale, scale)
  ctx.strokeStyle = gold + 'bb'
  ctx.lineWidth = 2 / scale
  ctx.stroke(path)
  ctx.restore()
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
    badge(placeName(p.profile, v.place_id), x, y + 26, mint)
  }
  if (review || z > 6) {
    const points = review ? trace : trace.slice(lowerBound(trace, now - 150000), lowerBound(trace, Math.floor(now + 150000) + 1))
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
  const current = position(tracks[p.id] ?? [], now)
  if (!review && current) {
    const [x, y] = screen([current.x, -current.y])
    circle(x, y, 5, current.actual ? gold : null, gold, 2)
    badge(p.id + ' · ' + (current.actual ? 'GPS' : current.lastKnown ? 'ostatni GPS' : '≈'), x, y - 24, gold)
  }
  return hits
}
