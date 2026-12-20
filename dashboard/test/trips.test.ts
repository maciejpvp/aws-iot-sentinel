import test from 'node:test'
import assert from 'node:assert/strict'
import {
  matchingTrips,
  meanClock,
  routeFilter,
  tripPoints,
  tripSummary,
  type Trip,
} from '../src/lib/trips.ts'

const trip = (id: string, start: number, end: number): Trip => ({
  from_visit_id: id,
  origin: 'A',
  destination: 'B',
  start_ms: start * 60000,
  end_ms: end * 60000,
  distance_m: 1000,
})

test('local clock means wrap at midnight, reject cancelling directions and round to minutes', () => {
  assert.equal(meanClock([23 * 60 + 50, 10]), '00:00')
  assert.equal(meanClock([23 * 60 + 59, 0, 1]), '00:00')
  assert.equal(meanClock([480, 510]), '08:15')
  assert.equal(meanClock([0, 720]), '—')
  assert.equal(meanClock([]), '—')
})

test('average duration uses elapsed time even across midnight or an offset change', () => {
  const trips = [trip('a', 1430, 1450), { ...trip('b', 1550, 1590), distance_m: 3000 }]
  const result = tripSummary(trips, (ms) => (ms / 60000 + (ms >= 1580 * 60000 ? 60 : 0)) % 1440)
  assert.equal(result.duration, 30)
  assert.equal(result.distance, 2)
  assert.equal(result.minutes, 60)
  assert.equal(result.departure, '00:50')
  assert.equal(result.arrival, '01:50')
  assert.equal(tripSummary([], () => 0).duration, null)
})

test('repeat selection uses the published direction and departures in range, singles may cross boundaries', () => {
  const r = { Origin: 'A', Destination: 'B', Days: 2, Trips: 2, First: 600000 }
  const trips = [
    trip('early', 5, 15),
    trip('first', 10, 20),
    { ...trip('return', 50, 60), origin: 'B', destination: 'A' },
    trip('last', 1450, 1470),
    trip('outside', 1460, 1480),
  ]
  const events = { trips, recurring: [r] }
  const from = 10 * 60000,
    until = 1460 * 60000
  assert.deepEqual(matchingTrips(events, routeFilter(r), from, until), [trips[1], trips[3]])
  assert.deepEqual(matchingTrips({ ...events, recurring: [] }, routeFilter(r), from, until), [])
  assert.deepEqual(matchingTrips(events, { trip: 'early' }, from, until), [trips[0]])
  assert.deepEqual(matchingTrips(events, { trip: 'unknown' }, from, until), [])
})

test('map shows only the GPS samples inside each half-open trip window', () => {
  const points = [9, 10, 19, 20, 25, 30, 39, 40].map((m) => ({
    measured_ms: m * 60000,
    lat_deg: 0,
    lon_deg: 0,
    accuracy_m: 1,
    available_ms: m * 60000,
  }))
  assert.deepEqual(tripPoints(points, trip('a', 10, 20)), points.slice(1, 3))
  assert.deepEqual(tripPoints(points, trip('b', 30, 40)), points.slice(5, 7))
  assert.deepEqual(tripPoints(points, trip('c', 41, 60)), [])
})
