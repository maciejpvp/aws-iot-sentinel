import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, moving, fromFilter, saveGroup, validTree, type Block } from '../src/lib/groups.ts'

test('save, reload, rename and copy retain a definition without members or window', () => {
  const root = fromFilter({ region: 'Chelsea', cohort: 'moving' })!
  const original = { id: 'a', name: ' One ', root }
  const saved = JSON.parse(JSON.stringify(saveGroup([], original)))
  assert.equal(saved[0].name, 'One')
  assert.deepEqual(saved[0].root.children[1], moving)
  const edited = saveGroup(saved, { id: 'a', name: 'Two', root: all })!
  assert.equal(edited.length, 1)
  assert.equal(edited[0].name, 'Two')
  assert.equal(saveGroup(edited, { ...original, id: 'b', name: 'two' }), null)
  assert.equal(saveGroup(edited, { ...original, id: 'b' })!.length, 2)
  assert.equal(saveGroup(edited, { ...original, name: '  ' }), null)
})
test('only aggregate device dimensions can be reused or compared', () => {
  for (const filter of [
    { device: 'a' },
    { cohort: 'older' },
    { origin: 'Chelsea' },
    { place: 'poi' },
    { cells: ['1:2'] },
  ]) {
    assert.equal(fromFilter({ ...filter, movement: 'long' }), undefined)
  }
  const valid = (root: Block) => validTree(root, ['Chelsea'], ['long', 'local'])
  assert.ok(valid(fromFilter({ region: 'Chelsea', cohort: 'moving' })!))
  assert.ok(!valid({ op: 'OR', children: Array(64).fill(moving) }))
  for (const field of ['device', 'age', 'owner', 'phone_id', '__proto__', 'local_hour']) {
    assert.ok(!valid({ op: 'AND', children: [{ field, op: '=', value: '1' }] } as Block))
  }
})
