import { placeName } from './places'
import {
  geography,
  meters,
  landmarks,
  coords,
  time,
  date,
  categories,
  workspace,
  places,
  phones,
  type Filter,
  type Analysis,
  type Cluster,
} from './release'
import { detailZoom, markerPosition, type Layer, type SpatialRow, type RegionPhone } from './spatial'
import { lowerBound } from './selection'
import { streetAnchor, streetLabels } from './streetLabels'
import { position, type Tracks } from './playback'
import type { Coord, Point, Review, Phone, Truth } from './types'
export type Camera = { cx: number; cy: number; z: number; area?: string }
export const devices = new Map(phones.map((p) => [p.id, p]))
export function ownerName({ device }: RegionPhone) {
  return [device.owner.firstName, device.owner.lastName].join(' ').trim() || device.id
}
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
  handset?: RegionPhone
  textBox?: { x: number; y: number; w: number }
  label: string
}
export type Scene = {
  layer: Layer
  rows: SpatialRow[]
  hover?: string
  selected?: SpatialRow
  detailArea?: string
  handsets?: RegionPhone[]
  flows: boolean
  poi: boolean
  deviceGroup: boolean
  restricted: boolean
  dist: Analysis['Distribution'][number]
  tracks: Tracks
  filter: Filter
  data: Analysis
  now: number
  slot: number
  phone: Phone | null
  tripLines?: Point[][]
  review: Review | null
  truth: Truth
}

export function viewport(camera: Camera, W: number, H: number, dark: boolean) {
  const { cx, cy, z } = camera
  const scale = Math.min(W / 6400, H / 7400) * z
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
const labels = streetLabels(
  streets,
  regions.map((region) => region.point),
)

export function drawBase(
  base: CanvasRenderingContext2D,
  { W, H, z, screen, project, scale: s, dark, panX, panY }: Frame,
  showRegionNames: boolean,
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
  if (showRegionNames && z > 1.4)
    for (const { name, point } of regions) {
      if (used.some(([a, b]) => Math.abs(a - point[0]) * s < 115 && Math.abs(b - point[1]) * s < 40)) continue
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
function trajectory(trace: Point[]) {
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
  return path
}

export function tripCamera(lines: Point[][]): Camera {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const line of lines)
    for (const p of line) {
      const [x, y] = meters(coords(p))
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  if (!Number.isFinite(left)) return initial
  return {
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
    z: Math.min(50, 4900 / Math.max(1, right - left, bottom - top)),
  }
}

export function gpsPoints({ dist, tracks, now }: Pick<Scene, 'dist' | 'tracks' | 'now'>) {
  return Object.entries(dist.Movement).flatMap(([id, movement]) => {
    const point = position(tracks[id] ?? [], now)
    if (!point) return []
    const kind = point.actual ? 'Pomiar GPS' : point.lastKnown ? 'Ostatnia pozycja' : 'Interpolacja'
    return [
      { ...point, id, label: kind + ' · ' + categories[movement].label, color: categories[movement].color },
    ]
  })
}
export function drawLayer(
  ctx: CanvasRenderingContext2D,
  { W, H, z, scale, project, screen, dark, panX, panY }: Frame,
  {
    dist,
    phone,
    review,
    tripLines,
    truth,
    now,
    tracks,
    filter,
    data,
    deviceGroup,
    restricted,
    flows,
    poi,
    layer,
    rows,
    selected,
    hover,
    handsets,
    detailArea,
  }: Scene,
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
    if (flows && !restricted)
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
    const ink = dark ? '#121327' : '#ffffff'
    const violet = dark ? '#b9a7ff' : '#6742b2'
    const edge = dark ? '#f5f7ff' : '#161732'
    const labels: Hit[] = []
    if (layer === 'gps' && !restricted) {
      for (const q of gpsPoints({ dist, tracks, now })) {
        const [x, y] = screen([q.x, -q.y])
        if (x < -8 || x > W + 8 || y < -8 || y > H + 8) continue
        const { id, color, label } = q
        const device = devices.get(id)
        const handset = device && { device, area: undefined, at: now, x: q.x, y: q.y }
        if (q.lastKnown) {
          ctx.fillStyle = color
          ctx.fillRect(x - 3, y - 3, 6, 6)
          ctx.strokeStyle = ink
          ctx.lineWidth = 1
          ctx.strokeRect(x - 3, y - 3, 6, 6)
        } else circle(x, y, 3, q.actual ? color : null, q.actual ? ink : color, 1.5)
        if (hover === id) circle(x, y, 7, null, edge, 2)
        const hit = { x, y, r: 9, id, label, handset }
        hits.push(hit)
        if (z >= detailZoom) labels.push(hit)
      }
    }
    if (handsets && !restricted) {
      for (const p of handsets) {
        const [x, y] = screen([p.x, -p.y])
        if (x < -8 || x > W + 8 || y < -8 || y > H + 8) continue
        const id = p.device.id
        const local = p.area === detailArea
        const marker = local ? markerPosition(x, y, labels, W, H) : { x, y }
        const hit = { ...marker, id, handset: p, r: local ? 10 : 6, label: p.area ?? 'Telefon' }
        if (marker.x !== x || marker.y !== y) {
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(marker.x, marker.y)
          ctx.strokeStyle = id === hover ? mint : violet + 'cc'
          ctx.lineWidth = id === hover ? 2 : 1
          ctx.stroke()
        }
        hits.push(hit)
        if (local) labels.push(hit)
        else circle(x, y, 3, dark ? '#98a7bc' : '#6a7c92', ink)
      }
      for (const { x, y } of labels) circle(x, y, 5, violet, ink, 1.5)
      const active = hits.find((p) => p.id === hover)
      if (active?.handset) {
        circle(active.x, active.y, 7, mint, ink, 2)
        const [x, y] = screen([active.handset.x, -active.handset.y])
        circle(x, y, 3, ink, mint, 1.5)
      }
    }
    if (labels.length) {
      ctx.font = '600 12px system-ui'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const occupied = hits.map(({ x, y }) => ({ x, y, w: 7, h: 7 }))
      const budget = Math.min(120, Math.floor((W * H) / 4700))
      let drawn = 0
      for (const mark of labels) {
        const { x, y, handset } = mark
        if (drawn >= budget) break
        if (!handset) continue
        const name = ownerName(handset)
        const w = ctx.measureText(name).width / 2 + 5
        const spot = [
          [x + w + 8, y],
          [x - w - 8, y],
          [x, y - 19],
          [x, y + 19],
          [x + w + 19, y - 21],
          [x - w - 19, y - 21],
          [x + w + 19, y + 21],
          [x - w - 19, y + 21],
        ].find(
          ([a, b]) =>
            a > w + 4 &&
            a < W - w - 4 &&
            b > 15 &&
            b < H - 32 &&
            !(a + w > W - 50 && b < 125) &&
            !occupied.some((p) => Math.abs(p.x - a) < p.w + w + 2 && Math.abs(p.y - b) < p.h + 11),
        )
        if (!spot) continue
        const [a, b] = spot
        mark.textBox = { x: a, y: b, w }
        if (Math.abs(b - y) > 20) {
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(a - Math.sign(a - x) * w, b)
          ctx.lineWidth = 1
          ctx.strokeStyle = edge + 'aa'
          ctx.stroke()
        }
        ctx.fillStyle = dark ? '#101720ea' : '#fffffff2'
        ctx.beginPath()
        ctx.roundRect(a - w, b - 10, w * 2, 20, 4)
        ctx.fill()
        ctx.fillStyle = mark.id === hover ? mint : edge
        ctx.fillText(name, a, b)
        occupied.push({ x: a, y: b, w, h: 10 })
        drawn++
      }
    }
    const symbols = (handsets ? [] : rows).map(({ id, name, count, cluster }) => {
      const [x, y] = cluster ? screen([cluster.X, -cluster.Y]) : anchor(name)
      const r = Math.min(
        layer === 'cells' ? Math.max(3, scale * 110) : 20,
        Math.max(
          4,
          Math.sqrt(count / Math.max(1, rows[0].count)) * Math.min(17, H / 23) * Math.min(1.5, Math.sqrt(z)),
        ),
      )
      const label =
        name +
        ' · ' +
        count +
        (deviceGroup ? ' telefonogodz.' : restricted ? ' osób w okresie' : ' tel. w godzinie')
      return { id, x, y, r, label, count, cluster, region: cluster ? undefined : name }
    })
    if (layer === 'clusters') {
      const side = workspace.side * scale
      const cells = new Map(dist.Cells.map((c) => [c.Cells[0], c]))
      for (const { cluster, id } of symbols) {
        ctx.fillStyle = violet + (id === selected?.id || id === hover ? '99' : '50')
        for (const key of cluster!.Cells) {
          const c = cells.get(key)!
          const [x, y] = screen([c.X, -c.Y])
          ctx.fillRect(x - side / 2, y - side / 2, Math.max(1, side - 1), Math.max(1, side - 1))
          hits.push({ x, y, r: side / 2, id, cluster, label: 'Skupisko · ' + cluster!.Total + ' tel.' })
        }
      }
    }
    const priority = (id: string) => (id === hover ? 2 : id === selected?.id ? 1 : 0)
    const ordered = symbols.toSorted((a, b) => priority(a.id) - priority(b.id))
    for (const mark of ordered) {
      const { x, y, r, id, cluster } = mark
      let fill = violet
      if (layer === 'cells' && cluster) {
        const top = Object.keys(cluster.Counts).sort((a, b) => cluster.Counts[b] - cluster.Counts[a])[0]
        fill = categories[top].color
      }
      circle(x, y, r, fill, ink, 1.4)
      if (priority(id)) circle(x, y, r + 2, null, edge, 2)
      hits.push({ ...mark, r: Math.max(8, r) })
    }
    ctx.font = '650 11px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = ink
    for (const mark of ordered) {
      const { x, y, r, count, id } = mark
      if (layer === 'cells' || ctx.measureText(String(count)).width + 4 > 2 * r || r < 8) continue
      if (!priority(id) && symbols.some((m) => m !== mark && Math.hypot(x - m.x, y - m.y) < r + m.r + 1))
        continue
      ctx.fillText(String(count), x, y + 0.5)
    }
    // Place names beside their anchors, leaving crowded labels to the synchronized list.
    const boxes: { x: number; y: number; w: number }[] = []
    ctx.font = '550 12px system-ui'
    ctx.lineWidth = 3
    ctx.strokeStyle = dark ? '#101319' : '#f7fbff'
    ctx.fillStyle = dark ? '#e6eaf2' : '#263249'
    for (const { x, y, id, r, region } of symbols) {
      if (x < 0 || y < 0 || x > W || y > H) continue
      if (!region || boxes.length >= Math.floor(7 * z)) continue
      const w = ctx.measureText(region).width / 2
      const sign = x < W / 2 ? -1 : 1
      for (const u of [x + sign * (r + 7 + w), x - sign * (r + 7 + w)]) {
        if (u < w + 4 || u > W - w - 6 || y < 10 || y > H - 22 || (u + w > W - 55 && y < 125)) continue
        if (symbols.some((m) => Math.abs(u - m.x) < w + m.r + 4 && Math.abs(y - m.y) < m.r + 10)) continue
        if (boxes.some((b) => Math.abs(u - b.x) < w + b.w + 10 && Math.abs(y - b.y) < 25)) continue
        ctx.strokeText(region, u, y)
        ctx.fillText(region, u, y)
        const box = { x: u, y, w }
        boxes.push(box)
        hits.find((mark) => mark.id === id)!.textBox = box
        break
      }
    }
    const active = symbols.find((mark) => mark.id === (hover ?? selected?.id))
    if (active && active.x >= 0 && active.x <= W && active.y >= 0 && active.y <= H) {
      const { x, y, id, region, count, r } = active
      const label = (region ?? rows.find((row) => row.id === id)!.name) + ' · ' + count
      const half = ctx.measureText(label).width / 2 + 12
      badge(label, Math.max(half, Math.min(W - half, x)), y < r + 32 ? y + r + 18 : y - r - 18, edge)
    }
    const ids =
      !poi || restricted
        ? []
        : filter.place
          ? [filter.place]
          : Object.keys(data.Visits)
              .sort((a, b) => data.Visits[b] - data.Visits[a])
              .slice(0, 8)
    for (const id of ids) {
      const p = places[id]
      if (!p) continue
      const [x, y] = project([p.Lon, p.Lat])
      ctx.strokeStyle = dark ? '#dce4ef' : '#394459'
      ctx.strokeRect(x - 4, y - 4, 8, 8)
      if (filter.place) badge(p.Name, x, y - 22, dark ? '#e4edf7' : '#283646')
      hits.unshift({ x, y, r: 9, id, place: id, label: p.Name + ' · ' + p.Kind })
    }
    return hits
  }
  const p = phone
  const trace = review ? review.points : p.points
  const paths = tripLines ?? [trace]
  ctx.save()
  ctx.translate(panX, panY)
  ctx.scale(scale, scale)
  ctx.strokeStyle = tripLines ? blue + (paths.length > 1 ? '85' : 'ff') : gold + 'bb'
  ctx.lineWidth = (tripLines ? 3 : 2) / scale
  ctx.lineCap = 'round'
  for (const line of paths) ctx.stroke(trajectory(line))
  ctx.restore()
  if (tripLines) {
    for (const line of tripLines) {
      if (!line.length) continue
      for (const q of line) {
        const [x, y] = project(coords(q))
        if (x < 0 || y < 0 || x > W || y > H) continue
        if (tripLines.length === 1 || z > 8) circle(x, y, 2, blue, '')
        hits.push({
          x,
          y,
          id: p.id,
          r: 7,
          label: date(q.measured_ms) + ' · ' + time(q.measured_ms, true) + ' · ±' + q.accuracy_m + ' m',
        })
      }
      circle(...project(coords(line[0])), 5, mint, '#121826', 1.5)
      const [x, y] = project(coords(line.at(-1)!))
      ctx.fillStyle = gold
      ctx.fillRect(x - 4, y - 4, 8, 8)
    }
    return hits
  }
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
    const points = review
      ? trace
      : trace.slice(lowerBound(trace, now - 150000), lowerBound(trace, Math.floor(now + 150000) + 1))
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
