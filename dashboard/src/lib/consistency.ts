// The workspace, baseline and group caches all live for the lifetime of the page.
export class ReleaseGuard {
  id = ''
  stale = false
  private failed = false

  check(headers: Headers, retry: () => void) {
    const id = headers.get('X-Release-ID')
    if (this.failed || !id || (this.id && id !== this.id)) {
      if (!this.failed && id) {
        this.failed = true
        retry()
      }
      throw Error('Inconsistent release')
    }
    this.id = id
    this.stale ||= headers.get('X-Release-Stale') === 'true'
  }
}
