import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeName, placeDetails } from '../src/lib/places.ts'

test('geography is separate from IDs and profile hypotheses', () => {
  const profile = {
    home: { place_id: 'M1', status: 'stable', eligible_days: 10, score: 1 },
    places: [],
    predictions: [],
    labels: {
      M1: { name: 'Example Street', kind: 'Ulica', confirmed: false },
      M2: { name: 'Example Cafe', kind: 'Gastronomia', confirmed: true },
    },
  }
  assert.equal(placeName(profile, 'M1'), '≈ Example Street')
  assert.equal(placeDetails(profile, 'M1'), 'Przybliżenie · ID M1')
  assert.equal(placeName(profile, 'M2'), '✓ Example Cafe')
  assert.equal(placeName(profile, 'M3'), 'Nieznane miejsce')
  assert.equal(placeName(profile, ''), 'Otwarta wizyta')
})
