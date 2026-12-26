import test from 'node:test'
import assert from 'node:assert/strict'
import { ReleaseGuard } from '../src/lib/consistency.ts'

test('discard mixed responses and retry the entire workspace only once', () => {
  const guard = new ReleaseGuard()
  let retries = 0
  const check = (id: string, stale = false) =>
    guard.check(new Headers({ 'X-Release-ID': id, 'X-Release-Stale': String(stale) }), () => retries++)
  check('a')
  check('a', true)
  check('a')
  assert.equal(guard.stale, true)
  assert.throws(() => check('b'))
  assert.throws(() => check('a'))
  assert.equal(retries, 1)
  assert.throws(() => new ReleaseGuard().check(new Headers(), () => retries++))
  assert.equal(retries, 1)
})
