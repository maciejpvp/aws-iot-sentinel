import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allVisits, measure, matchReports, type Cell, type Report } from '../src/lib/activity.ts'
import { compatible, publicPlaces, validTree, type ActivitySchema, type Block } from '../src/lib/groups.ts'

const cell: Cell = {
  Start: 1,
  End: 8,
  Category: 'Park',
  Area: '',
  DayType: 'Weekend',
  Period: '',
  Visits: 20,
  Minutes: 900,
  MorningCount: 0,
  MorningMinutes: 0,
}
const a: Report = {
  SQL: '',
  Size: 100,
  Cells: [cell, { ...cell, DayType: 'Pon.–pt.', Visits: 50, Minutes: 1200 }, { ...cell, Start: 8 }],
}
const b: Report = { SQL: '', Size: 50, Cells: [cell, { ...cell, DayType: 'Pon.–pt.', Visits: 15 }] }
test('weekly rates use common category-weeks and the registered population', () => {
  const rows = matchReports([a, b], 'frequency')
  assert.deepEqual(
    rows.map((r) => measure(r, 'frequency')),
    [70, 70],
  )
  assert.equal(measure(rows[0], 'duration'), 30)
  assert.equal(measure(rows[0], 'popularity', [cell]), (100 * 20) / 70)
  assert.equal(measure(rows[0], 'morning'), null)
  assert.equal(measure(a, 'morning', [{ ...cell, MorningCount: 10, MorningMinutes: 5450 }]), 545)
  assert.equal(measure(a, 'days', [cell]), 10)
  assert.equal(measure(a, 'days', [a.Cells[1]]), 10)
  assert.equal(matchReports([a], 'days')[0].Cells.length, 2)
  assert.equal(
    matchReports([a, { ...b, Cells: [{ ...cell, Category: 'Gastronomia' }] }], 'duration')[0].Cells.length,
    0,
  )
})
test('saved activity definitions cannot mix personal attributes, technical units or axes', () => {
  const schema: ActivitySchema = {
    segments: {
      older: { Axis: 'age', Value: '45+', Size: 30 },
      young: { Axis: 'age', Value: '18–44', Size: 40 },
      job: { Axis: 'occupation', Value: 'office', Size: 10 },
    },
    fields: { category: ['Wszystkie', 'Park'], area: [], weekday_name: [], day_type: [], day_period: [] },
    weeks: [],
  }
  const g = { id: 'a', name: 'A', segment: 'older', root: publicPlaces }
  assert.ok(compatible(g, { ...g, id: 'b', segment: 'young' }, schema))
  for (const segment of ['job', undefined, 'bad'])
    assert.ok(!compatible(g, { ...g, id: 'b', segment }, schema))
  assert.ok(validTree(publicPlaces, [], [], schema))
  assert.ok(allVisits(publicPlaces))
  for (const field of ['occupation', 'age', 'device', 'movement', 'region'])
    assert.ok(
      !validTree({ op: 'AND', children: [{ field, op: '=', value: 'Park' }] } as Block, [], ['Park'], schema),
    )
})
