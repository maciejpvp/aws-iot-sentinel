import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectedWeek, overlap } from '../src/lib/discovery.ts'

test('only completed weeks are selected, the pinned roster survives range changes', () => {
  const weeks = [
    { Start: 'first', From: 0, Until: 167 },
    { Start: 'second', From: 167, Until: 335 },
  ]
  assert.equal(selectedWeek(weeks, 166, null), undefined)
  assert.equal(selectedWeek(weeks, 167, null), weeks[0])
  assert.equal(selectedWeek(weeks, 335, null), weeks[1])
  assert.equal(selectedWeek(weeks, 335, 'first'), weeks[0])
  assert.equal(selectedWeek(weeks, 335, 'missing'), undefined)
})

test('comparison protects small intersections and complements in either order', () => {
  const a = Array.from({ length: 20 }, (_, i) => String(i))
  const b = Array.from({ length: 20 }, (_, i) => String(i + 10))
  assert.equal(overlap(a, b, 10), 10)
  assert.equal(overlap(b, a, 10), 10)
  assert.equal(overlap(a, b.slice(1), 10), undefined)
  assert.equal(overlap(a, b.concat('0'), 10), undefined)
  assert.equal(overlap(a, a, 10), 20)
})
