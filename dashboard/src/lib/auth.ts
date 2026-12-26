import { dashboardPath } from '../routes'
import { ReleaseGuard } from './consistency'

export const release = new ReleaseGuard()
const retryKey = 'sentinel.releaseRetry'
let refreshing = false
let token = ''
const encode = (data: Uint8Array) =>
  btoa(String.fromCharCode(...data)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

export async function authenticate() {
  if (import.meta.env.DEV) return
  const config = await fetch('/auth.json', { cache: 'no-store' })
  if (!config.ok) throw Error('Missing Cognito configuration')
  const { login, client } = await config.json()
  const redirect = location.origin + '/'
  const query = new URLSearchParams(location.search)
  const code = query.get('code')
  if (query.has('error')) {
    history.replaceState(null, '', '/')
    throw Error('Login failed')
  }
  if (code) {
    const returnPath = sessionStorage.getItem('sentinel.returnPath')
    sessionStorage.removeItem('sentinel.returnPath')
    history.replaceState(null, '', dashboardPath(returnPath))
    const verifier = sessionStorage.getItem('pkce')
    const state = sessionStorage.getItem('state')
    sessionStorage.removeItem('pkce')
    sessionStorage.removeItem('state')
    if (!verifier || !state || state !== query.get('state')) throw Error('Invalid callback')
    const res = await fetch(login + '/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: client, code, redirect_uri: redirect, code_verifier: verifier,
      }),
    })
    if (!res.ok) throw Error('Token exchange failed')
    token = (await res.json()).access_token
    if (!token) throw Error('Missing access token')
    refreshing = sessionStorage.getItem(retryKey) === '1'
    sessionStorage.removeItem(retryKey)
    return
  }
  const state = crypto.randomUUID()
  const verifier = encode(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  sessionStorage.setItem('state', state)
  sessionStorage.setItem('sentinel.returnPath', dashboardPath(location.pathname + location.search))
  sessionStorage.setItem('pkce', verifier)
  location.replace(login + '/oauth2/authorize?' + new URLSearchParams({
    response_type: 'code', client_id: client, redirect_uri: redirect, state,
    scope: 'openid sentinel/analytics sentinel/devices',
    code_challenge_method: 'S256', code_challenge: encode(new Uint8Array(digest)),
  }))
  return new Promise<never>(() => {})
}

export async function apiFetch(path: string, init: RequestInit) {
  if (!path.startsWith('/api/v1/')) throw Error('Invalid API path')
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', 'Bearer ' + token)
  // Let the user retry explicitly. A persistent 401 must not restart OAuth in a loop.
  if (refreshing) headers.set('X-Refresh-Release', '1')
  const response = await fetch(path, { ...init, headers, redirect: 'error' })
  if (token && (response.ok || response.headers.has('X-Release-ID'))) {
    init.signal?.throwIfAborted()
    const stale = release.stale
    release.check(response.headers, () => {
      if (refreshing) return
      sessionStorage.setItem(retryKey, '1')
      location.reload()
    })
    if (!stale && release.stale) window.dispatchEvent(new Event('release-stale'))
  }
  return response
}
