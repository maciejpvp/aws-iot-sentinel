import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowedLayer, markerPosition, needsGps, regionPhones, spatialRows } from '../src/lib/spatial.ts'

test('age and aggregate releases cannot request tracks, even after restoring GPS', () => {
  assert.equal(allowedLayer('gps', true, true), 'regions')
  assert.equal(allowedLayer('clusters', true, true), 'regions')
  assert.equal(allowedLayer('gps', false, false), 'regions')
  assert.equal(allowedLayer('cells', false, false), 'cells')
  assert.equal(needsGps(false, false, 'gps', true, true), false)
  assert.equal(needsGps(true, true, 'gps', true, true), false)
  assert.equal(needsGps(true, false, 'clusters', true, false), false)
  assert.equal(needsGps(true, false, 'gps', false, false), false)
  assert.equal(needsGps(true, false, 'gps', true, false), true)
  assert.equal(needsGps(true, false, 'regions', false, true), true)
})

test('the ranking uses published counts and a cluster selection expires at the hour boundary', () => {
  const cluster = {
    Cells: ['1:0', '2:0'],
    Counts: {},
    Total: 9001,
    Density: 0,
    X: 0,
    Y: 0,
    DX: 0,
    DY: 0,
    Members: null,
  }
  const dist = { Areas: { West: 1, East: 9000 }, Clusters: [cluster], Cells: [] }
  const data = { Regions: { West: 30, East: 20 }, Distribution: [dist, dist] }
  const regions = spatialRows(data, 0, false, 'regions')
  assert.deepEqual(
    regions.map((r) => r.count),
    [9000, 1],
  )
  assert.deepEqual(
    spatialRows(data, 0, true, 'regions').map((r) => r.count),
    [30, 20],
  )
  const rows = spatialRows(data, 0, false, 'clusters')
  assert.equal(rows.length, dist.Clusters.length)
  assert.equal(rows[0].cluster, cluster)
  assert.notEqual(rows[0].id, spatialRows(data, 1, false, 'clusters')[0].id)
  assert.deepEqual(spatialRows(data, 0, false, 'gps'), [])
  assert.deepEqual(spatialRows({ ...data, Regions: {} }, 0, true, 'regions'), [])
})

test('only an unrestricted simulation can reveal regional fixes on zoom', () => {
  assert.equal(needsGps(true, false, 'regions', true, false, true), true)
  assert.equal(needsGps(true, true, 'regions', true, false, true), false)
  assert.equal(needsGps(false, false, 'regions', true, false, true), false)
  assert.equal(needsGps(true, false, 'clusters', true, false, true), false)
  assert.equal(needsGps(true, false, 'regions', false, false, true), false)
})

test('regional dots use filtered membership and the last fix strictly inside the hour, once per phone', () => {
  const owner = { firstName: 'A', lastName: 'B', nationality: 'PL', age: 30 }
  const devices = new Map(['a', 'b', 'c', 'd'].map((id) => [id, { id, owner }]))
  const cell = {
    Area: 'Park',
    Cells: ['1:0'],
    Members: ['a', 'b', 'd'],
    Total: 3,
    X: 375,
    Y: 125,
    Counts: {},
    Density: 0,
    DX: 0,
    DY: 0,
  }
  const points = regionPhones(
    [cell, { ...cell, Members: null }],
    {
      a: [
        [100, 1, 1],
        [190, 3700, 102],
        [200, 0, 0],
      ],
      b: [[100, 3200, 510]],
      c: [[111, 3000, 600]],
      d: [
        [99, 3100, 500],
        [200, 3100, 600],
      ],
    },
    devices,
    100,
    200,
  )
  assert.deepEqual(
    points.map((p) => [p.device.id, p.area, p.at, p.x, p.y]),
    [
      ['a', 'Park', 190, 370, 10.2],
      ['b', 'Park', 100, 320, 51],
    ],
  )
})

test('coincident fixes have distinct click targets near the edge without changing the source', () => {
  const placed: { x: number; y: number }[] = []
  for (let i = 0; i < 12; i++) {
    const p = markerPosition(10, 10, placed, 300, 200)
    assert.ok(p.x >= 6 && p.y >= 6)
    assert.ok(placed.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= 11))
    placed.push(p)
  }
  assert.deepEqual(placed[0], { x: 10, y: 10 })
})
