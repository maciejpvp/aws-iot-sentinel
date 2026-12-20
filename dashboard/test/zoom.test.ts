import { test } from 'node:test'
import assert from 'node:assert/strict'
import { areaView, wheelZoom, zoomAt } from '../src/lib/zoom.ts'

test('wheel zoom scales with distance, normalizes units and limits large jumps', () => {
  const tick = wheelZoom(1, 0, -100)
  assert.ok(tick > 1.2 && tick < 1.25)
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

test('region zoom fits the published cells and ignores other neighbourhoods', () => {
  const cell = {
    Area: 'Park',
    Cells: ['1:0'],
    Members: null,
    Total: 1,
    X: 375,
    Y: 125,
    Counts: {},
    Density: 0,
    DX: 0,
    DY: 0,
  }
  const frame = { W: 900, H: 450, z: 2, scale: 0.12 }
  const camera = areaView(
    [cell, { ...cell, X: 875, Y: 1125 }, { ...cell, Area: 'Other', X: 7000 }],
    'Park',
    250,
    frame,
  )!
  assert.equal(camera.area, 'Park')
  assert.equal(camera.cx, 625)
  assert.equal(camera.cy, -625)
  assert.ok(camera.z >= 3 && (1250 * camera.z * frame.scale) / frame.z <= frame.H)
  assert.equal(areaView([], 'Park', 250, frame), undefined)
})
