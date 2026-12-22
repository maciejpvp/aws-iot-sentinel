import { apiFetch } from './auth'
import { windowFor } from './windows'
import { lowerBound } from './selection'
import type { Manifest, Geography, Phone, Location, Coord, Device } from './types'
export type Filter = {
  origin?: string
  cohort?: string
  place?: string
  device?: string
  region?: string
  movement?: string
  cells?: string[]
}
export type Cluster = {
  Area?: string
  Cells: string[]
  Counts: Record<string, number>
  Total: number
  Density: number
  X: number
  Y: number
  DX: number
  DY: number
  Members: string[] | null
}
type Flow = { From: string; To: string; Movement: string; Count: number }
export type Analysis = {
  Routines?: import('./groupStats').Routines
  Related: Record<string, number>
  Regions: Record<string, number>
  Visits: Record<string, number>
  Routes: Flow[]
  Hours: number
  Series: {
    HourMS: number
    Total: number
    Classified: number
    Moving: number
    Previous: number | null
    PreviousMoving: number | null
    Forecast: number | null
    Low: number | null
    High: number | null
    P: number | null
    N: number
  }[]
  Distribution: {
    Movement: Record<string, string>
    Flows: Flow[]
    Areas: Record<string, number>
    Counts: Record<string, number>
    Clusters: Cluster[]
    Cells: Cluster[]
  }[]
  MAE: number | null
  Correlation: number | null
  Cases: number
  Pairs: number
}
export const categories: Record<string, { label: string; color: string }> = {
  stationary: { label: 'Poniżej 100 m', color: '#688fff' },
  local: { label: '100 m – <1 km', color: '#42cfb1' },
  long: { label: 'Od 1 km', color: '#aa8bfa' },
  partial: { label: 'Odstęp <30 min', color: '#f4b863' },
}
export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch('/api/v1/' + path, { signal })
  if (!res.ok) throw Error('Release unavailable')
  return res.json()
}
export function analyze(
  f: Filter,
  range?: [number, number],
  signal?: AbortSignal,
  discovery?: { discovery_id: string; week: string; release: string },
) {
  const q = new URLSearchParams(discovery)
  if (range) {
    q.set('from', String(hours[range[0]]))
    q.set('until', String(hours[range[1]] + hour))
  }
  for (const k of ['cohort', 'place', 'device', 'origin'] as const) if (f[k]) q.set(k, f[k]!)
  if (f.region) q.set('region', f.region)
  if (f.movement) q.set('movement', f.movement)
  f.cells?.forEach((c) => q.append('cell', c))
  return get<Analysis>('population?' + q, signal)
}
export const workspace = await get<{
  discovery?: { weeks: import('./discovery').Week[]; version: number; release: string }
  group_overview?: boolean
  activity?: import('./groups').ActivitySchema
  dimensions: { region: Record<string, boolean>; movement: Record<string, boolean> }
  companions?: Record<string, string>
  places?: Record<string, { ID: string; Name: string; Kind: string; Lon: number; Lat: number }>
  cohorts?: Record<string, { Name: string; MinAge: number; MaxAge: number }>
  manifest?: Manifest
  geography?: Geography
  regions: { Name: string; Lon: number; Lat: number }[]
  devices: Record<string, { ID: string; Owner: Device['owner'] }>
  start: number
  end: number
  timezone: string
  minimum: number
  side: number
}>('workspace')
export const { start, end } = workspace
export const hour = 3600000
export const hours = Array.from({ length: (end - start) / hour }, (_, i) => start + i * hour)
export const iso = new Intl.DateTimeFormat('sv-SE', { timeZone: workspace.timezone }).format
export const dates = hours.map(iso)
export const days = Array.from(new Set(dates))
export const dayStart = (value: string) => hours.findIndex((h) => iso(h) === value)
export const lastWeek = windowFor(dates, hours.length - 1, 7)
export const geography = workspace.geography ?? { features: [] }
export const manifest = workspace.manifest
export const day = manifest?.days.at(-1)
export const phones: Device[] = Object.values(workspace.devices).map((p) => ({ id: p.ID, owner: p.Owner }))
export async function inspect(
  device: Device,
  [lo, hi]: [number, number],
  signal?: AbortSignal,
): Promise<Phone> {
  const result = await get<Pick<Phone, 'profile' | 'events' | 'points' | 'evidence'>>(
    'devices/' + encodeURIComponent(device.id) + '?from=' + hours[lo] + '&until=' + (hours[hi] + hour),
    signal,
  )
  result.events.trips.sort((a, b) => a.start_ms - b.start_ms)
  return { ...device, ...result }
}
export const lastPoint = (p: Phone, ms: number) => p.points[lowerBound(p.points, Math.floor(ms) + 1) - 1]
export const coords = (p: Location): Coord => [p.lon_deg, p.lat_deg]
export const number = (n: number | null | undefined, d = 0) =>
  n == null ? '—' : n.toLocaleString('pl-PL', { maximumFractionDigits: d })
export const pct = (x: number | null) => (x == null ? '—' : number(x * 100, 1) + '%')
const dateFmt = (opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('pl-PL', { timeZone: workspace.timezone, ...opts })
const timeFmt = dateFmt({ hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
export const time = (t: number, seconds = false) => timeFmt.format(t).slice(0, seconds ? 8 : 5)
export function localMinute(t: number) {
  const [h, m, s] = time(t, true).split(':').map(Number)
  return h * 60 + m + s / 60
}
export const date = dateFmt({ day: 'numeric', month: 'short', year: 'numeric' }).format
const localOffset = dateFmt({ timeZoneName: 'shortOffset' })
function formatBoundary(t: number) {
  const clock = time(t)
  if (clock !== time(t - hour) && clock !== time(t + hour)) return clock
  return clock + ' ' + localOffset.formatToParts(t).find((p) => p.type === 'timeZoneName')?.value
}
const boundaries = [...hours, end].map(formatBoundary)
export const boundary = (t: number) => boundaries[(t - start) / hour]
export const period = (slot: number) => boundary(hours[slot]) + ' – ' + boundary(hours[slot] + hour)
export const landmarks = workspace.regions.map(({ Name, Lon, Lat }): [string, number, number] => [
  Name,
  Lon,
  Lat,
])
export const meters = ([lon, lat]: Coord): Coord => [(lon + 73.99) * 84460, (40.75 - lat) * 111050]

export const places = workspace.places ?? {}
export const cohorts = workspace.cohorts ?? {}
