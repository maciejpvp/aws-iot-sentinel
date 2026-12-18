import { test } from 'node:test'
import assert from 'node:assert/strict'
import { streetAnchor, streetLabels } from '../src/lib/streetLabels.ts'

test('panning past an anchor does not move its street name to another segment', () => {
  const streets = [
    streetAnchor('A', [0, 0], [60, 0]),
    streetAnchor('A', [150, 0], [150, 60]),
    streetAnchor('B', [180, 0], [240, 0]),
    streetAnchor('A', [400, 0], [460, 0]),
  ]
  const visible = (left: number) =>
    streetLabels(streets, [])
      .filter(({ minScale }) => minScale <= 1)
      .filter(({ x }) => x >= left && x <= left + 500)
      .sort((a, b) => a.x - b.x)
      .map(({ name, x }) => [name, x - left])
  assert.deepEqual(visible(-1), [['A', 1], ['B', 181], ['A', 401]])
  assert.deepEqual(visible(1), [['B', 179], ['A', 399]])
})

test('zooming in reveals a short segment without replacing a nearby longer one', () => {
  const labels = streetLabels([
    streetAnchor('A', [0, 0], [0, 30]),
    streetAnchor('A', [120, 0], [240, 0]),
  ], [])
  const visible = (scale: number) =>
    labels.filter((a) => a.minScale < scale).map(({ x, angle }) => [x, angle])
  const original = [[120, 0]]
  assert.deepEqual(visible(0.5), original)
  assert.deepEqual(visible(1.5), original)
  assert.deepEqual(visible(4), [...original, [0, Math.PI / 2]])
  assert.deepEqual(visible(1.5), original)
})
