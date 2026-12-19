import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  availability,
  timeAt,
  timelineValues,
  compareHours,
  busiestHour,
  windowFor,
  sharedMovement,
  activityByHour,
} from '../src/lib/windows.ts'
test('calendar ranges preserve short and repeated local hours and clamp to release', () => {
  const dates = ['a', 'a', 'b', 'c', 'c', 'c', 'd']
  assert.deepEqual(windowFor(dates, 3, 2), [2, 5])
  assert.deepEqual(windowFor(dates, 0, 2), [0, 2])
  assert.deepEqual(windowFor(dates, 4, 30), [0, 6])
})
test('hour profile skips suppressed observations and keeps drilldown times', () => {
  const rows = [1, 0, 2].map((Classified, HourMS) => ({ Classified, HourMS, Moving: 1 }))
  assert.deepEqual(activityByHour(rows, () => 8)[8], { moving: 2, total: 3, times: [0, 2] })
})
test('shared classes skip missing data, self and different movement', () => {
  assert.deepEqual(
    sharedMovement(
      [
        { a: 'local', b: 'local', c: 'long' },
        { a: 'long', c: 'long', b: 'long' },
        { c: 'long' },
        { a: 'partial', b: 'partial' },
      ],
      'a',
    ),
    [
      ['b', 2],
      ['c', 1],
    ],
  )
})

test('playback starts at the latest observed peak, skipping suppressed hours', () => {
  const rows = [1, 4, 4, 0].map((Moving, HourMS) => ({ Classified: 8, Moving, HourMS }))
  assert.equal(busiestHour([...rows, { HourMS: 4, Classified: 0, Moving: 9 }]), 2)
})

test('comparisons weight only matched classified hours', () => {
  const rows = [10, 0, 20, 1].map((Classified, HourMS) => ({
    HourMS,
    Total: Classified,
    Classified,
    Moving: Classified ? 1 : 0,
  }))
  const other = [0, 10, 2, 1].map((Classified, HourMS) => ({
    HourMS,
    Total: Classified,
    Classified,
    Moving: Classified,
  }))
  assert.deepEqual(compareHours(rows, other), [
    { moving: 2, total: 21 },
    { moving: 3, total: 3 },
  ])
})

test('independent timeline gaps, real zeros and matched UTC denominators', () => {
  const a = [10, -1, 0, 10, 10].map((Total, HourMS) => ({
    Total,
    HourMS,
    Classified: Total > 0 ? 10 : 0,
    Moving: HourMS === 3 ? 11 : 0,
  }))
  const b = a.map((r, i) => ({ ...r, Total: 20, Classified: 20, Moving: 10, HourMS: i === 4 ? 5 : i }))
  const hours = [0, 1, 2, 3, 4]
  assert.deepEqual(timelineValues(a, hours, true), [0, null, null, null, 0])
  assert.deepEqual(timelineValues(b, hours, true), [50, 50, 50, 50, null])
  assert.deepEqual(compareHours(a, b), [
    { total: 10, moving: 0 },
    { total: 20, moving: 10 },
  ])
  assert.match(availability(a[1], 1, true)!, /ukryty/)
  assert.match(availability(a[2], 2, true)!, /obserwacji/)
  assert.deepEqual(timelineValues([{ HourMS: 0, Total: 1, Classified: 1, Moving: 1 }], hours, false), [1])
})

test('seeking uses elapsed seconds and clamps captured drags to the window', () => {
  const start = Date.UTC(2026, 2, 8, 5)
  for (const hours of [1, 23, 24, 25, 167, 720]) {
    const end = start + hours * 3600000
    assert.equal(timeAt(-0.2, start, end), start)
    assert.equal(timeAt(0.5, start, end), (start + end) / 2)
    assert.equal(timeAt(1, start, end), end - 1000)
    assert.equal(timeAt(1.2, start, end), end - 1000)
  }
})
