import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const [domain, login, pin] = process.argv.slice(2)
const browser = await chromium.launch({ chromiumSandbox: true, env: { HOME: process.env.HOME, PATH: process.env.PATH } })
let phase = 'preflight'
try {
  if (domain !== 'preflight') {
    const { Username, Password } = JSON.parse(readFileSync(0, 'utf8'))
    const origin = 'https://' + domain
    const auth = 'https://' + login
    const page = await browser.newPage({ serviceWorkers: 'block' })
    page.setDefaultTimeout(30000)
    let requests = 0
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (++requests > 100 || ![origin, auth].includes(url.origin)) return route.abort()
      return route.continue()
    })

    phase = 'anonymous API denial'
    const denied = await page.request.get(origin + '/api/v1/workspace', { maxRedirects: 0 })
    assert.equal(denied.status(), 401)
    phase = 'Cognito login'
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    await page.waitForURL(url => url.origin === auth)
    const form = page.locator('form:visible').filter({ has: page.locator('input[type=password]:visible') })
    await form.locator('input[name=username]:visible').fill(Username)
    assert.equal(new URL(page.url()).origin, auth)
    assert.equal(new URL(await form.getAttribute('action') || '', page.url()).origin, auth)
    await form.locator('input[type=password]:visible').fill(Password)
    const [response, population] = await Promise.all([
      page.waitForResponse(origin + '/api/v1/workspace'),
      page.waitForResponse(r => r.url().startsWith(origin + '/api/v1/population?')),
      form.locator('input[type=password]:visible').press('Enter'),
    ])
    phase = 'authenticated workspace'
    assert.equal(response.status(), 200)
    const data = await response.json()
    assert.equal(data.manifest.input_sha256, pin)
    assert.equal(data.manifest.clean_rows, 281608)
    assert.equal(data.end - data.start, 7 * 86400000)
    assert.ok(Object.keys(data.devices).length >= 25)
    phase = 'population and map'
    assert.equal(population.status(), 200)
    assert.equal((await population.json()).Series.length, 168)
    await page.getByRole('heading', { name: 'Przegląd populacji' }).waitFor()
    await page.getByLabel(/Mapa Manhattanu/).waitFor()
    assert.equal(new URL(page.url()).origin, origin)
    assert.ok(requests <= 100)
    console.log('Cognito PKCE, JWT, workspace, population and map OK')
  }
} catch {
  // URLs, callback codes, tokens, credentials and response bodies stay out of logs.
  console.error('Browser check failed at ' + phase)
  process.exitCode = 1
} finally {
  await browser.close()
}
