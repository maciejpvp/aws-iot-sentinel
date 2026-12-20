import test from 'node:test'
import assert from 'node:assert/strict'
import { stayAverages, staySummary } from '../src/lib/stays.ts'

const zone = { timeZone: 'America/New_York' }
const date = new Intl.DateTimeFormat('sv-SE', zone).format
const format = new Intl.DateTimeFormat('pl-PL', {
  ...zone,
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
}).format
const H = 3600000
function clock(t: number) {
  const [h, m] = format(t).split(':').map(Number)
  return h * 60 + m
}
function summary(start: string, count: number, ranges: number[][]) {
  const at = (h: number) => Date.parse(start) + h * H
  return staySummary(
    ranges.map(([a, b]) => ({ place_id: 'A', start_ms: at(a), end_ms: at(b) })),
    Array.from({ length: count }, (_, i) => at(i)),
    date,
    clock,
  )
}
test('Sunday night to Monday stays a single visit but splits dwell at the week boundary', () => {
  const s = summary('2026-02-01T00:00-05:00', 72, [[18, 31]])
  assert.equal(s.history.length, 1)
  assert.deepEqual(
    s.days.map((d) => d.ms / H),
    [0, 7, 6],
  )
  assert.deepEqual(
    s.weeks.map((w) => [w.days, w.ms / H]),
    [
      [2, 7],
      [1, 6],
    ],
  )
  assert.deepEqual(s.weekdays[0], { active: 1, days: 1, ms: 7 * H })
  assert.equal(s.hours[7].ms, 0)
  assert.equal(s.hours[6].days, 3)
})
test('two visits during one hour count once for frequency and preserve gaps and history', () => {
  const s = summary('2026-02-02T00:00-05:00', 24, [
    [1.5, 2],
    [1, 1.25],
  ])
  assert.equal(s.history[0].end_ms, s.days[0].start + 2 * H)
  assert.deepEqual(s.hours[1], { active: 1, days: 1, ms: 0.75 * H })
  assert.equal(s.weekdays[0].active, 1)
  assert.equal(s.hours[2].ms, 0)
  assert.equal(summary('2026-02-02T00:00-05:00', 1, []).days[0].ms, 0)
})
test('missing and repeated New York clock hours use elapsed time', () => {
  const fall = summary('2026-11-01T00:00-04:00', 25, [[0, 25]])
  assert.deepEqual(fall.hours[1], { active: 1, days: 1, ms: 2 * H })
  assert.equal(fall.days.length, 1)
  const spring = summary('2026-03-08T00:00-05:00', 23, [[0, 23]])
  assert.equal(spring.hours[2].days, 0)
  assert.equal(spring.weekdays[6].ms, 23 * H)
})

test('seven-day mean spans calendar weeks and clipped endpoints do not skew typical hours', () => {
  const start = Date.parse('2026-02-04T00:00-05:00')
  const s = staySummary(
    [
      { place_id: 'A', start_ms: start, end_ms: start + 7 * H, clipped_start: true },
      { place_id: 'A', start_ms: start + 162 * H, end_ms: start + 168 * H, clipped_end: true },
    ],
    Array.from({ length: 168 }, (_, i) => start + i * H),
    date,
    clock,
  )
  assert.equal(s.weeks.length, 2)
  assert.equal(
    stayAverages(
      s.days.reduce((sum, d) => sum + d.ms, 0),
      s.days.length,
    ).week,
    13 * H,
  )
  assert.equal(s.arrival, '18:00')
  assert.equal(s.departure, '07:00')
  assert.equal(stayAverages(H, 1).week, null)
})
