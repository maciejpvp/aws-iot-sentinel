import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wheelZoom, zoomAt } from '../src/lib/zoom.ts'

test('wheel zoom scales with distance, normalizes units and limits large jumps', () => {
  const tick = wheelZoom(1, 0, -100)
  assert.ok(tick > 1 && tick < 1.1)
  assert.ok(Math.abs(wheelZoom(1, 0, -1) ** 100 - tick) < 1e-12)
  assert.equal(wheelZoom(1, 1, 3), wheelZoom(1, 0, 48))
  assert.equal(wheelZoom(1, 2, 1), wheelZoom(1, 0, 1000))
  assert.equal(wheelZoom(109, 0, -100), 110)
  assert.equal(wheelZoom(0.84, 0, 100), 0.82)
})

test('intermediate zoom frames keep the map point under the cursor', () => {
  let camera = { cx: 10, cy: 20, z: 2 }
  for (const z of [2.01, 2.15, 1.9, 2]) {
    camera = zoomAt(camera, z, 80, -60)
    assert.ok(Math.abs((50 - camera.cx) * z - 80) < 1e-10)
    assert.ok(Math.abs((-10 - camera.cy) * z + 60) < 1e-10)
  }
})
