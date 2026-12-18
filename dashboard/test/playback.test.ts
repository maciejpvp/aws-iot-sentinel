import { test } from 'node:test'
import assert from 'node:assert/strict'
import { position, type Fix } from '../src/lib/playback.ts'
test('interpolate only inside covered spans', () => {
  const points: Fix[] = [
    [0, 0, 20],
    [30000, 100, 0],
    [90000, 80, 40],
  ]
  assert.deepEqual(position(points, 15000), { x: 5, y: 1, actual: false })
  assert.equal(position(points, 30000)?.actual, true)
  assert.deepEqual(position(points, 31000), { x: 10, y: 0, actual: false, lastKnown: true })
  assert.deepEqual(position(points, 90001), { x: 8, y: 4, actual: false, lastKnown: true })
  for (const t of [-1, 75001, 135001]) assert.equal(position(points, t), null)
})

test('stationary phone remains visible between GPS fixes', () => {
  assert.deepEqual(position([[0, 100, 200], [30000, 100, 200]], 15000), { x: 10, y: 20, actual: false })
})
