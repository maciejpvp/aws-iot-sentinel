import { apiFetch } from '../lib/auth'
import { useEffect, useState } from 'react'
import {
  publicPlaces,
  compatible,
  all,
  fromFilter,
  moving,
  saveGroup,
  validTree,
  type Group,
} from '../lib/groups'
import { allVisits, segmentName, type Metric, type Report } from '../lib/activity'
import { workspace, hours, hour, categories, type Analysis, type Filter } from '../lib/release'

const deviceKey = 'sentinel.groups.v1'
export const regions = [...workspace.regions.map((r) => r.Name), 'Pozostałe rejony']
export const schema = workspace.activity
const valid = (g: Group) =>
  (!g.segment || (!!schema && typeof g.segment === 'string' && Object.hasOwn(schema.segments, g.segment))) &&
  validTree(g.root, regions, Object.keys(categories), g.segment ? schema : undefined)
const initial: Group[] = [
  { id: 'all', name: 'Wszystkie obserwacje', root: all },
  { id: 'moving', name: 'Przemieszczenie ≥ 100 m', root: moving },
  ...(workspace.dimensions?.movement.long
    ? [
        {
          id: 'short',
          name: 'Bez przemieszczeń od 1 km',
          root: {
            op: 'AND' as const,
            children: [{ field: 'movement' as const, op: '<>' as const, value: 'long' }],
          },
        },
      ]
    : []),
  ...Object.keys(workspace.dimensions?.movement ?? {})
    .filter((k) => Object.hasOwn(categories, k))
    .map((value) => ({
      id: value,
      name: categories[value].label,
      root: { op: 'AND' as const, children: [{ field: 'movement' as const, op: '=' as const, value }] },
    })),
]
const deviceBlank: Group = {
  id: '',
  name: '',
  root: {
    op: 'AND',
    children: [
      {
        field: 'movement',
        op: '=',
        value: Object.keys(workspace.dimensions?.movement ?? {})[0] ?? 'stationary',
      },
    ],
  },
}

const segments = Object.entries(schema?.segments ?? {}).map(([segment, s]) => ({
  id: segment,
  name: segmentName(s),
  segment,
  root: publicPlaces,
}))
const activityKey = 'sentinel.activity.v1'
const activityBlank: Group = { id: '', name: '', root: publicPlaces, segment: segments[0]?.id }
function readGroups(storageKey: string): Group[] {
  const defaults = storageKey === activityKey ? segments : initial
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved === null) return defaults
    const items: Group[] = JSON.parse(saved)
    return items.filter(
      (g) =>
        g &&
        typeof g.id === 'string' &&
        !!g.id &&
        g.id !== 'pin' &&
        typeof g.name === 'string' &&
        !!g.name.trim() &&
        !!g.segment === (storageKey === activityKey) &&
        valid(g),
    )
  } catch {
    return defaults
  }
}
type Result = Report | { SQL: string; Series: Analysis['Series'] }
const cache = new Map<string, Result[]>()
export function useGroups(tab: string, lo: number, hi: number, filter: Filter) {
  const [semantic, setSemantic] = useState(segments.length > 0)
  const [selectedMetric, setMetric] = useState<Metric>('frequency')
  const [devices, setDevices] = useState(() => readGroups(deviceKey))
  const [activities, setActivities] = useState(() => readGroups(activityKey))
  const saved = semantic ? activities : devices
  const setSaved = semantic ? setActivities : setDevices
  const storageKey = semantic ? activityKey : deviceKey
  const blank = semantic ? activityBlank : deviceBlank
  const [deviceDraft, setDeviceDraft] = useState<Group>(deviceBlank)
  const [activityDraft, setActivityDraft] = useState<Group>(activityBlank)
  const draft = semantic ? activityDraft : deviceDraft
  const setDraft = semantic ? setActivityDraft : setDeviceDraft
  const [ids, setIDs] = useState(['all', 'short'])
  const [failed, setFailed] = useState(false)
  const context = fromFilter(filter)
  const [pin, setPin] = useState<Group>()
  const choices = !semantic && pin ? [...saved, pin] : saved
  const a = choices.find((g) => g.id === ids[0]) ?? choices[0]
  const partners = (group: Group) => choices.filter((g) => compatible(group, g, schema))
  const candidates = a ? partners(a) : []
  const b = candidates.find((g) => g.id === ids[1]) ?? candidates[0]
  const pair = tab === 'Porównanie' && a && b ? [a, b] : undefined
  const groups = pair ?? (tab === 'Kreator grup' ? [draft] : [])
  const unfiltered = groups.every((g) => allVisits(g.root))
  const metric =
    (selectedMetric === 'morning' || selectedMetric === 'parks') && !unfiltered ? 'frequency' : selectedMetric
  const invalid = !groups.every(valid)
  const body =
    groups.length && !invalid
      ? JSON.stringify(
          groups.map(({ segment, root }) =>
            segment
              ? {
                  segment,
                  root: metric === 'parks' ? { field: 'category', op: '=', value: 'Park' } : root,
                  morning: metric === 'morning',
                }
              : root,
          ),
        )
      : ''
  const path =
    '/api/v1/groups' + (semantic ? '/activity' : '') + '?from=' + hours[lo] + '&until=' + (hours[hi] + hour)
  function switchMode(next: boolean) {
    if (next === semantic) return
    setSemantic(next)
    setIDs(next ? [] : ['all', 'short'])
  }
  const key = path + body
  const [response, setResponse] = useState<{ key: string; results?: Result[] }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!body) return
    const cached = cache.get(key)
    if (cached) {
      setResponse({ key, results: cached })
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal: controller.signal,
        })
        if (!res.ok) throw Error()
        const results: Result[] = await res.json()
        if (controller.signal.aborted) return
        if (cache.size >= 12) cache.delete(cache.keys().next().value!)
        cache.set(key, results)
        setResponse({ key, results })
      } catch {
        if (!controller.signal.aborted) setResponse({ key })
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [body, key, path, retry])
  const current = body && response?.key === key ? response : undefined
  function persist(next: Group[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setFailed(false)
    } catch {
      setFailed(true)
    }
    if (draft.id && !next.some((g) => g.id === draft.id)) setDraft(blank)
    setSaved(next)
  }
  const next = saveGroup(saved, draft)
  function save() {
    if (!next || !current?.results) return
    if (!draft.id) {
      const id = crypto.randomUUID()
      next[next.length - 1].id = id
      setIDs([id, a?.id])
    }
    persist(next)
    setDraft(blank)
  }
  return {
    unfiltered,
    semantic,
    switchMode,
    blank,
    metric,
    setMetric,
    partners,
    reports: semantic ? (current?.results as Report[] | undefined) : undefined,
    saved,
    choices,
    context,
    invalid,
    pin,
    setPin,
    draft,
    setDraft,
    save,
    failed,
    persist,
    pair,
    a,
    b,
    setIDs,
    results: semantic
      ? undefined
      : (current?.results as { SQL: string; Series: Analysis['Series'] }[] | undefined),
    canSave: !!next && !!current?.results,
    nameError: !next,
    error: !!current && !current.results,
    retry: () => {
      setResponse(undefined)
      setRetry(retry + 1)
    },
  }
}
