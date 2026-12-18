import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTruth, reviewFor } from '../src/lib/selection.ts'
import type { Manifest } from '../src/lib/types'

test('evidence uses the half-open review window and selects the first sample at departure', () => {
  const evidence = { source_id: 'v1', review_start_ms: 15, review_end_ms: 60, end_ms: 28 }
  const points = [0, 15, 30, 45, 60].map((measured_ms) => ({
    measured_ms,
    lat_deg: 0,
    lon_deg: 0,
    accuracy_m: 1,
    available_ms: measured_ms,
  }))
  assert.deepEqual(reviewFor(evidence, points), { ...evidence, points: points.slice(1, 4), index: 1 })
  assert.equal(reviewFor(evidence, []), null)
})

test('comparison only accepts coordinates for phones from the active release', () => {
  const manifest = {
    run_id: 'r01',
    release_id: 'v01',
    days: [{ phones: [{ phone_id: 'p017' }] }],
  } as Manifest
  const point = { phone_id: 'p017', lat_deg: 40, lon_deg: -74 }
  const input = { run_id: 'r01', release_id: 'v01', places: [point] }
  assert.deepEqual(parseTruth(JSON.stringify(input), manifest), [point])
  for (const invalid of [
    { release_id: 'v02' },
    { run_id: 'r02' },
    { places: [] },
    { places: [{ ...point, lat_deg: 92 }] },
    { places: [{ ...point, phone_id: 'p018' }] },
  ]) {
    assert.throws(() => parseTruth(JSON.stringify({ ...input, ...invalid }), manifest))
  }
})
