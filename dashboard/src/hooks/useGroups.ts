import { topics } from '../lib/groupStats'
import { slugs } from '../routes'
import type { Update } from './useRoute'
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
import { metrics, allVisits, segmentName, type Metric, type Report } from '../lib/activity'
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
function linkedGroup(value: string | null, id: string, name: string, semantic: boolean) {
  if (!value || !id) return
  try {
    const { root, segment } = JSON.parse(value)
    const group = { root, segment, id, name }
    if (!!segment === semantic && valid(group)) return group
  } catch {
    return
  }
}
function definition(group?: Group) {
  if (group) return JSON.stringify({ root: group.root, segment: group.segment })
}
type DeviceResult = Pick<Analysis, 'Regions' | 'Series'> & { SQL: string }
type Result = Report | DeviceResult
const cache = new Map<string, Result[]>()
export function useGroups(
  tab: string,
  lo: number,
  hi: number,
  filter: Filter,
  query: URLSearchParams,
  params: Record<string, string | undefined>,
  update: Update,
) {
  const semantic = segments.length > 0 && params.mode !== 'devices'
  const selectedMetric =
    (Object.keys(metrics).find((k) => k === query.get('metric')) as Metric | undefined) ?? 'frequency'
  const setMetric = (metric: Metric) => update({ metric })
  function path(next: string, id?: string, mode = semantic) {
    return (
      '/groups/' +
      (mode ? 'population' : 'devices') +
      '/' +
      slugs[next] +
      (id ? '/' + encodeURIComponent(id) : '')
    )
  }
  const [devices, setDevices] = useState(() => readGroups(deviceKey))
  const [activities, setActivities] = useState(() => readGroups(activityKey))
  function open(group: Group) {
    update(
      {
        region: undefined,
        cohort: undefined,
        cell: undefined,
        movement: undefined,
        origin: undefined,
        place: undefined,
        selected: undefined,
        inspect: undefined,
        layer: undefined,
        area: undefined,
        device: undefined,
        part: undefined,
        metric: undefined,
        rule: definition(group),
        a: undefined,
        b: undefined,
        left: undefined,
        right: undefined,
        chart: undefined,
        full: undefined,
        q: undefined,
      },
      path('Statystyki', group.id, !!group.segment),
    )
  }
  const saved = semantic ? activities : devices
  const setSaved = semantic ? setActivities : setDevices
  const storageKey = semantic ? activityKey : deviceKey
  const blank = semantic ? activityBlank : deviceBlank
  const [deviceDraft, setDeviceDraft] = useState<Group>(deviceBlank)
  const [activityDraft, setActivityDraft] = useState<Group>(activityBlank)
  const edited = semantic ? activityDraft : deviceDraft
  const shared =
    params.groupId &&
    linkedGroup(query.get('rule'), params.groupId, tab === 'Statystyki' ? 'Udostępniona grupa' : '', semantic)
  const local = saved.find((g) => g.id === params.groupId)
  const draft = edited.id === (params.groupId ?? '') ? edited : (local ?? (shared || blank))
  const setDraft = semantic ? setActivityDraft : setDeviceDraft
  const ids = [query.get('a') ?? 'all', query.get('b') ?? 'short']
  function setIDs([a, b]: string[]) {
    const left = choices.find((g) => g.id === a)
    const right = left && partners(left).find((g) => g.id === b)
    update({ a, b, left: definition(left), right: definition(right) })
  }
  const [failed, setFailed] = useState(false)
  const context = fromFilter(filter)
  const pin = linkedGroup(query.get('pin'), 'pin', query.get('pinLabel')?.slice(0, 160) || 'Przypięte', false)
  const setPin = (group?: Group) =>
    update({
      pin: definition(group),
      pinLabel: group?.name,
      ...(!group && ids.includes('pin')
        ? { a: undefined, b: undefined, left: undefined, right: undefined }
        : {}),
    })
  const choices = !semantic && pin ? [...saved, pin] : [...saved]
  for (const [index, key] of ['left', 'right'].entries()) {
    const id = ids[index]
    const pos = choices.findIndex((g) => g.id === id)
    const group = linkedGroup(
      query.get(key),
      id,
      choices[pos]?.name ?? 'Grupa ' + (index ? 'B' : 'A'),
      semantic,
    )
    if (group) choices[pos < 0 ? choices.length : pos] = group
  }
  const a = choices.find((g) => g.id === ids[0]) ?? choices[0]
  const partners = (group: Group) => choices.filter((g) => compatible(group, g, schema))
  const candidates = a ? partners(a) : []
  const b = candidates.find((g) => g.id === ids[1]) ?? candidates[0]
  const pair = tab === 'Porównanie' && a && b ? [a, b] : undefined
  const active =
    tab === 'Statystyki' ? (local ?? (params.groupId === 'pin' ? pin : shared || undefined)) : undefined
  const catalog = [...activities, ...devices]
  if (active && !catalog.some((g) => g.id === active.id)) catalog.push(active)
  if (active && !choices.some((g) => g.id === active.id)) choices.push(active)
  const groups = pair ?? (active ? [active] : tab === 'Kreator grup' ? [draft] : [])
  const topic = Object.keys(topics).find((k) => k === query.get('metric')) ?? 'all'
  const weekly =
    semantic &&
    (tab === 'Kreator grup' ||
      (!!active && query.get('part') === 'activity') ||
      (!!pair && Object.hasOwn(metrics, query.get('metric') ?? '')))
  const overview = semantic && !weekly && !!workspace.group_overview
  const unfiltered = groups.every((g) => allVisits(g.root))
  const metric = weekly ? selectedMetric : 'frequency'
  const blocked = semantic && !unfiltered && (metric === 'morning' || metric === 'parks')
  const invalid = !groups.every(valid)
  const body =
    groups.length && !invalid && !blocked
      ? JSON.stringify(
          groups.map(({ segment, root }) =>
            segment
              ? {
                  segment,
                  overview: overview || undefined,
                  root: metric === 'parks' ? { field: 'category', op: '=', value: 'Park' } : root,
                  morning: metric === 'morning',
                }
              : root,
          ),
        )
      : ''
  const endpoint =
    '/api/v1/groups' + (semantic ? '/activity' : '') + '?from=' + hours[lo] + '&until=' + (hours[hi] + hour)
  function switchMode(next: boolean) {
    if (next === semantic) return
    update(
      { a: undefined, b: undefined, left: undefined, right: undefined },
      path(tab === 'Kreator grup' ? tab : 'Grupy', undefined, next),
    )
  }
  const key = endpoint + body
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
        const res = await apiFetch(endpoint, {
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
  }, [body, key, endpoint, retry])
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
  const next = saveGroup(saved, shared && !local ? { ...draft, id: '' } : draft)
  function save() {
    if (!next || !current?.results) return
    if (!draft.id || (shared && !local)) {
      const id = crypto.randomUUID()
      next[next.length - 1].id = id
      update({ a: id, b: a?.id, left: definition(next.at(-1)), right: definition(a) })
    }
    persist(next)
    setDraft(blank)
  }
  return {
    path,
    active,
    catalog,
    open,
    weekly,
    topic,
    definition,
    blocked,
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
    ids,
    setIDs,
    results: semantic ? undefined : (current?.results as DeviceResult[] | undefined),
    canSave: !!next && !!current?.results,
    nameError: !next,
    error: !!current && !current.results,
    retry: () => {
      setResponse(undefined)
      setRetry(retry + 1)
    },
  }
}
