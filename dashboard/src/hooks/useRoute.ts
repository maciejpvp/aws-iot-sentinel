import { useLocation, useMatches, useNavigate, useNavigation } from 'react-router'
import { useMemo, useRef } from 'react'
import { patchQuery, type Patch, type View } from '../routes'

export function useRoute() {
  const { pathname, search, key } = useLocation()
  const { id, params } = useMatches()[1]
  const query = useMemo(() => new URLSearchParams(search), [search])
  const go = useNavigate()
  const busy = useNavigation().state !== 'idle'
  // One click can change the view, filters and chart together. Commit them in one history entry.
  const pending = useRef<
    { path: string; query: URLSearchParams; replace: boolean; state?: unknown } | undefined
  >(undefined)
  function update(patch: Patch, path?: string, replace = false, state?: unknown) {
    if (!pending.current) {
      pending.current = { path: pathname, query: new URLSearchParams(search), replace, state }
      queueMicrotask(() => {
        const next = pending.current!
        pending.current = undefined
        const to = next.path + (next.query.size ? '?' + next.query : '')
        if (to !== pathname + search || busy) void go(to, { replace: next.replace, state: next.state })
      })
    }
    if (path) pending.current.path = path
    pending.current.replace &&= replace
    patchQuery(pending.current.query, patch)
  }
  return { view: id as View, params, query, key, busy, update, go, pathname }
}
export type Update = ReturnType<typeof useRoute>['update']
