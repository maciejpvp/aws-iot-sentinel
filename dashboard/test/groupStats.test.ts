import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activityShare, areaStats, sharedHours } from '../src/lib/groupStats.ts'

test('area comparison uses the whole group and excludes unavailable observations', () => {
  const Areas = { 'Central Park': { Visits: 40, People: 20, Minutes: 600 } }
  assert.deepEqual(areaStats({ Areas, Size: 50 }, 'Central Park'), { frequency: 80, reach: 40, minutes: 15 })
  assert.equal(areaStats({ Areas, Size: 100 }, 'Central Park')?.frequency, 40)
  assert.equal(areaStats({ Areas: {}, Size: 50 }, 'Central Park'), null)
})
test('movement is weighted by classified observations and empty hours stay unavailable', () => {
  assert.equal(
    activityShare([
      { Classified: 20, Moving: 10 },
      { Classified: 80, Moving: 0 },
    ]),
    10,
  )
  assert.equal(activityShare([{ Classified: 0, Moving: 0 }]), null)
})

test('comparison keeps UTC gaps on both sides when only one group has a reading', () => {
  const full = { Total: 50, Classified: 40, Moving: 20 }
  const gap = { Total: -1, Classified: 0, Moving: 0 }
  const a = [full, gap, full],
    b = [gap, full, full]
  assert.deepEqual(sharedHours(a, b), [gap, gap, full])
  assert.deepEqual(sharedHours(b, a), [gap, gap, full])
  assert.equal(a[0].Total, 50)
})
