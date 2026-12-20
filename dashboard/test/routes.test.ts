import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryRouter } from 'react-router'
import { dashboardPath, fallback, patchQuery, viewRoutes } from '../src/routes.ts'

test('nested resource identities and tabs survive direct links and browser history', async () => {
  const router = createMemoryRouter([...viewRoutes(true), fallback], {
    initialEntries: ['/people/owner-1/trips?page=2'],
  })
  const params = () => router.state.matches.at(-1)?.params
  assert.deepEqual(params(), { personId: 'owner-1', tab: 'trips' })
  await router.navigate('/people/owner-1/places/home/history')
  assert.equal(params()?.stayId, 'home')
  assert.equal(params()?.period, 'history')
  await router.navigate('/map/people/owner-1/routes/home/work')
  assert.equal(params()?.destination, 'work')
  await router.navigate('/groups/population/stats/age%2F45%2B?part=home')
  assert.equal(params()?.groupId, 'age/45+')
  assert.equal(params()?.tab, 'stats')
  await router.navigate('/groups/devices/builder/my-group')
  assert.equal(params()?.groupId, 'my-group')
  await router.navigate(-4)
  assert.equal(router.state.location.search, '?page=2')
  await router.navigate(1)
  assert.equal(params()?.period, 'history')
  router.dispose()
})

test('filters preserve unrelated data and repeated cells, while resets remove stale keys', () => {
  const query = new URLSearchParams('from=100&until=200&page=2')
  patchQuery(query, { region: 'A & B', cell: ['1:2', '-1:0'], page: undefined })
  const next = new URLSearchParams(query.toString())
  assert.deepEqual(next.getAll('cell'), ['1:2', '-1:0'])
  assert.equal(next.get('region'), 'A & B')
  assert.equal(next.has('page'), false)
  patchQuery(next, { cell: [], region: '' })
  assert.equal(next.toString(), 'from=100&until=200')
})

test('aggregate releases reject simulation-only routes', async () => {
  const router = createMemoryRouter([...viewRoutes(false), fallback])
  for (const path of ['/people/owner-1/trips', '/links', '/flows', '/unknown']) {
    await router.navigate(path)
    assert.equal(router.state.location.pathname, '/')
    assert.equal(router.state.historyAction, 'REPLACE')
  }
  router.dispose()
})

test('login preserves nested local paths and queries without accepting redirects or callback parameters', () => {
  for (const path of [
    '/groups/population/compare?metric=days',
    '/people/owner/trips?page=2',
    '/overview/weekly',
    '/map/gps',
    '/places/osm',
    '/forecast/weekly',
    '/flows/long',
    '/links/ages',
  ])
    assert.equal(dashboardPath(path), path)
  for (const path of [null, '//other.example', '/..//other.example', '/map?code=example', '/unknown'])
    assert.equal(dashboardPath(path), '/')
})
