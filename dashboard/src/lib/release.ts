import type {
  Manifest,
  City,
  Activity,
  Prediction,
  Metrics,
  Phone,
  Profile,
  Events,
  Point,
  Evidence,
  Geography,
  Location,
  Coord,
} from './types'

// Go verifies the release and restricts the payload to manifest references.
const data = document.getElementById('data')!
const files: Record<string, unknown> = JSON.parse(data.textContent!)
data.remove()
export const manifest = files['manifest.json'] as Manifest
export const day = manifest.days.at(-1)!
export const city = files[day.city] as City
export const { start_ms: start, end_ms: end } = city
export const hour = 3600000
export const geography = files[manifest.basemap] as Geography
export const population = files[manifest.population] as {
  hours: Activity[]
  flows: { hour_ms: number; trips: number }[]
}
export const forecasts = files[manifest.predictions] as { activity: Prediction[]; metrics: Metrics[] }
export const phones: Phone[] = day.phones.map((ref) => {
  const profile = files[ref.profile] as Profile
  const events = files[ref.events] as Events
  const points = ref.gps_hours
    .flatMap((h) => (files[h.path] as { points: Point[] }).points)
    .filter((p) => p.available_ms <= day.as_of_ms)
  events.trips.sort((a, b) => a.start_ms - b.start_ms)
  return {
    id: ref.phone_id,
    profile,
    events,
    points,
    evidence: (files[profile.evidence_path] as { items: Evidence[] }).items,
  }
})
export const hours = Array.from({ length: (end - start) / hour }, (_, i) => start + i * hour)
export const activity = hours.map((t) => population.hours.filter((r) => r.hour_ms === t))
export const projections = hours.map((t) => forecasts.activity.filter((r) => r.hour_ms === t))
export const lastPoint = (p: Phone, ms: number) => p.points.findLast((q) => q.measured_ms <= ms)
export const coords = (p: Location): Coord => [p.lon_deg, p.lat_deg]
export const number = (n: number | null | undefined, d = 0) =>
  n == null ? '—' : n.toLocaleString('pl-PL', { maximumFractionDigits: d })
export const pct = (x: number | null) => (x == null ? '—' : number(x * 100, 1) + '%')
const dateFmt = (opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('pl-PL', { timeZone: manifest.timezone, ...opts })
const timeFmt = dateFmt({ hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
export const time = (t: number, seconds = false) => timeFmt.format(t).slice(0, seconds ? 8 : 5)
export const date = (t: number) => dateFmt({ day: 'numeric', month: 'short', year: 'numeric' }).format(t)
export const period = (slot: number) => time(hours[slot]) + ' – ' + time(hours[slot] + hour)
export const placeName = (p: Profile, id: string) =>
  !id
    ? 'otwarta wizyta'
    : id === p.home?.place_id && p.home.status === 'stable'
      ? 'Dom'
      : id === p.work?.place_id && p.work.status === 'stable'
        ? 'Praca'
        : id
export function placeLabel(profile: Profile, id: string) {
  const name = placeName(profile, id)
  return !id || name === id ? name : name + ' · ' + id
}
export const landmarks: [string, number, number][] = [
  ['Chelsea', -74.0013, 40.7461],
  ['Hell’s Kitchen', -73.9939, 40.7635],
  ['Midtown', -73.981, 40.755],
  ['Hudson Yards', -74.0024, 40.7548],
  ['Flatiron', -73.9895, 40.7396],
  ['Gramercy', -73.9823, 40.736],
  ['Kips Bay', -73.9784, 40.7412],
  ['Murray Hill', -73.9759, 40.748],
  ['Greenwich Village', -73.9997, 40.7315],
  ['East Village', -73.9843, 40.7268],
  ['Upper East Side', -73.9608, 40.7695],
  ['Long Island City', -73.949, 40.7479],
  ['Turtle Bay', -73.968, 40.755],
  ['West Village', -74.0058, 40.7351],
  ['Central Park', -73.974, 40.7732],
  ['Times Square', -73.9851, 40.7581],
  ['Grand Central', -73.9772, 40.7527],
  ['Bryant Park', -73.9836, 40.7536],
  ['Penn Station', -73.9935, 40.7506],
  ['Union Square', -73.9904, 40.7359],
  ['NoMad', -73.9879, 40.746],
  ['SoHo', -74.001, 40.723],
  ['Garment District', -73.99, 40.7539],
  ['Columbus Circle', -73.982, 40.7681],
]
export const meters = ([lon, lat]: Coord): Coord => [(lon + 73.99) * 84460, (40.75 - lat) * 111050]
export function district(key: string) {
  const [x, y] = meters(city.cells[key])
  let name = '',
    dist = Infinity
  for (const [label, lon, lat] of landmarks) {
    const [a, b] = meters([lon, lat]),
      d = Math.hypot(a - x, b - y)
    if (d < dist) {
      dist = d
      name = label
    }
  }
  return name
}
