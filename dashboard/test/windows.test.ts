import { test } from 'node:test'
import assert from 'node:assert/strict'
import { busiestHour, windowFor, sharedMovement, activityByHour } from '../src/lib/windows.ts'
test('calendar ranges preserve short and repeated local hours and clamp to release', () => {
  const dates = ['a', 'a', 'b', 'c', 'c', 'c', 'd']
  assert.deepEqual(windowFor(dates, 3, 2), [2, 5])
  assert.deepEqual(windowFor(dates, 0, 2), [0, 2])
  assert.deepEqual(windowFor(dates, 4, 30), [0, 6])
})
test('hour profile skips suppressed observations and keeps drilldown times', () => {
  const rows = [1, -1, 2].map((Total, HourMS) => ({ Total, HourMS, Moving: 1 }))
  assert.deepEqual(activityByHour(rows, () => 8)[8], { moving: 2, total: 3, times: [0, 2] })
})
test('shared classes skip missing data, self and different movement', () => {
  assert.deepEqual(
    sharedMovement(
      [{ a: 'local', b: 'local', c: 'long' }, { a: 'long', c: 'long', b: 'long' }, { c: 'long' }],
      'a',
    ),
    [
      ['b', 2],
      ['c', 1],
    ],
  )
})

test('playback starts at the latest observed peak, skipping suppressed hours', () => {
  const rows = [1, 4, 4, 0].map((Moving, HourMS) => ({ Total: 8, Moving, HourMS }))
  assert.equal(busiestHour([...rows, { HourMS: 4, Total: -1, Moving: 9 }]), 2)
})
