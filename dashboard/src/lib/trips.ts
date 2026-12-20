import type { Events, Point } from './types'
import { lowerBound } from './selection.ts'

export type Trip = Events['trips'][number]
export type Repeat = Events['recurring'][number]
export type TripFilter = { trip: string } | { origin: string; destination: string }

export function routeFilter(r: Repeat): TripFilter {
  return { origin: r.Origin, destination: r.Destination }
}

export function sameRoute(r: Repeat, filter?: TripFilter) {
  return filter && 'origin' in filter && r.Origin === filter.origin && r.Destination === filter.destination
}

export function matchingTrips(
  events: Pick<Events, 'recurring' | 'trips'>,
  filter: TripFilter,
  from: number,
  until: number,
) {
  if ('trip' in filter) return events.trips.filter((t) => t.from_visit_id === filter.trip)
  if (!events.recurring.some((r) => sameRoute(r, filter))) return []
  return events.trips.filter(
    (t) =>
      t.origin === filter.origin &&
      t.destination === filter.destination &&
      t.start_ms >= from &&
      t.start_ms < until,
  )
}

export function tripPoints(points: Point[], t: Trip) {
  return points.slice(lowerBound(points, t.start_ms), lowerBound(points, t.end_ms))
}

// Local times live on a circle. Opposite directions have no unique average.
export function meanClock(minutes: number[]) {
  let x = 0,
    y = 0
  for (const min of minutes) {
    const angle = (min * Math.PI) / 720
    x += Math.cos(angle)
    y += Math.sin(angle)
  }
  if (Math.hypot(x, y) < 1e-8) return '—'
  const min = (Math.round((Math.atan2(y, x) * 720) / Math.PI) + 1440) % 1440
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0')
}

export function tripSummary(trips: Trip[], localMinute: (ms: number) => number) {
  const count = trips.length
  const durations = trips.map((t) => (t.end_ms - t.start_ms) / 60000)
  const minutes = durations.reduce((a, b) => a + b, 0)
  const km = trips.reduce((a, t) => a + t.distance_m, 0) / 1000
  return {
    count,
    km,
    minutes,
    duration: count ? minutes / count : null,
    distance: count ? km / count : null,
    departure: meanClock(trips.map((t) => localMinute(t.start_ms))),
    arrival: meanClock(trips.map((t) => localMinute(t.end_ms))),
  }
}
