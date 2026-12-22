import { selectedWeek, type Catalog } from './discovery'
import { layers } from './spatial'
import { replace, type LoaderFunctionArgs } from 'react-router'
import {
  analyze,
  get,
  categories,
  cohorts,
  hours,
  hour,
  inspect,
  lastWeek,
  manifest,
  phones,
  places,
  workspace,
  type Filter,
} from './release'
import type { Device, Phone } from './types'
import { reviewFor } from './selection'
import type { Range } from './windows'
const identity = (device: Device) => device.owner.id || device.id
export const personPath = (device: Device) => encodeURIComponent(identity(device))
let lastCatalog: { key: string; result: Catalog } | undefined
let baseline: ReturnType<typeof analyze> | undefined

export function inputs(url: URL, params: Record<string, string | undefined>) {
  const q = url.searchParams
  const interval: Range =
    q.has('from') || q.has('until')
      ? [hours.indexOf(Number(q.get('from'))), hours.indexOf(Number(q.get('until')) - hour)]
      : lastWeek
  if (interval[0] < 0 || interval[1] < interval[0]) throw replace('/')
  const filter: Filter = {}
  const id = q.get('device')
  const person = params.personId
  if (params.mode && !['devices', 'population', 'discovered'].includes(params.mode)) throw replace('/')
  if (
    params.kind &&
    (!['evidence', 'trajectory', 'trips', 'routes'].includes(params.kind) ||
      (params.kind === 'routes') !== !!params.destination)
  )
    throw replace('/')
  if (params.layer && !Object.hasOwn(layers, params.layer)) throw replace('/')
  if (id || person) {
    const device = phones.find(
      (p) => (!id || p.id === id) && (!person || identity(p) === person || p.id === person),
    )
    if (
      !manifest ||
      !device ||
      q.has('cohort') ||
      ['/', '/groups'].includes(url.pathname) ||
      url.pathname.startsWith('/groups/') ||
      url.pathname.startsWith('/overview/')
    )
      throw replace('/')
    filter.device = device.id
  } else {
    for (const key of ['movement', 'region', 'place', 'cohort', 'origin'] as const) {
      const value = q.get(key)
      if (!value) continue
      const values =
        key === 'movement' ? categories : key === 'place' ? places : key === 'cohort' ? cohorts : undefined
      if (
        (key === 'origin' && !manifest) ||
        (values ? !Object.hasOwn(values, value) : !workspace.regions.some((r) => r.Name === value))
      )
        throw replace('/')
      filter[key] = value
    }
    const cells = q.getAll('cell')
    if (cells.length) {
      if (cells.length > 256 || !cells.every((c) => /^-?\d{1,9}:-?\d{1,9}$/.test(c))) throw replace('/')
      filter.cells = cells
    }
  }
  return { interval, filter }
}
export async function loadAnalysis({ request, params }: LoaderFunctionArgs) {
  const { filter, interval } = inputs(new URL(request.url), params)
  const device = phones.find((p) => p.id === filter.device)
  const overview = await (baseline ??= analyze({}, lastWeek).catch((error) => {
    baseline = undefined
    throw error
  }))
  request.signal.throwIfAborted()
  const url = new URL(request.url)
  const q = url.searchParams
  const config = workspace.discovery
  const discovered = params.mode === 'discovered'
  const pin = q.get('discovery_id')
  const week = selectedWeek(config?.weeks ?? [], hours[interval[1]] + hour, q.get('week'))
  const stale = q.has('release') && q.get('release') !== config?.release
  const id = discovered ? params.groupId : url.pathname.startsWith('/groups') ? null : pin
  const forecast = url.pathname.startsWith('/forecast')
  const scope = week && config && !stale ? { week: week.Start, release: config.release } : undefined
  let catalog: Catalog | undefined
  if (scope) {
    const key = new URLSearchParams(scope).toString()
    if (lastCatalog?.key !== key) {
      const result = await get<Catalog>('discovery?' + key, request.signal)
      request.signal.throwIfAborted()
      lastCatalog = { key, result }
    }
    catalog = lastCatalog.result
  }
  const group = catalog?.Groups.find((g) => g.group_id === id)
  const missing = stale || (!!id && !group) || (q.has('week') && !week)
  const useGroup =
    group && scope && !forecast && !device && !params.mode && url.pathname != '/groups'
      ? { ...scope, discovery_id: group.group_id }
      : undefined
  const episodeID = url.pathname === '/map/gps' ? q.get('episode') : null
  const details =
    scope && (device?.owner.id || (group && (discovered || episodeID || url.pathname.startsWith('/links'))))
      ? get<Catalog>(
          'discovery?' +
            new URLSearchParams({
              ...scope,
              ...(device?.owner.id ? { person_id: device.owner.id } : { group_id: group!.group_id }),
            }),
          request.signal,
        )
      : undefined
  const other = catalog?.Groups.find((g) => g.group_id === q.get('compare_group') && g !== group)
  const stats = (g?: typeof group) =>
    discovered && scope && g && g.members.length >= workspace.minimum
      ? analyze({}, interval, request.signal, { ...scope, discovery_id: g.group_id })
      : undefined
  const [data, phone, detail, primary, secondary] = await Promise.all([
    discovered ||
    missing ||
    (!useGroup && !Object.keys(filter).length && interval[0] === lastWeek[0] && interval[1] === lastWeek[1])
      ? overview
      : analyze(forecast && pin ? {} : filter, interval, request.signal, useGroup),
    device ? inspect(device, interval, request.signal) : null,
    details,
    stats(group),
    stats(other),
  ])
  return {
    overview,
    data,
    phone,
    filter,
    interval,
    discovery: {
      discovered,
      week,
      catalog,
      group,
      detail,
      episode:
        episodeID && useGroup && detail && Object.hasOwn(detail.Proof, episodeID)
          ? detail.Proof[episodeID]
          : undefined,
      other,
      primary,
      secondary,
      stale,
      missing,
      pin,
      useGroup,
    },
  }
}

export function evidence(phone: Phone, kind: string, id: string, index: number) {
  const trip = phone.events.trips.find((t) => t.from_visit_id === id)
  const evidence =
    kind === 'trajectory' && trip
      ? { source_id: id, end_ms: trip.start_ms, review_start_ms: trip.start_ms, review_end_ms: trip.end_ms }
      : phone.evidence.find((e) => e.source_id === id)
  const review = evidence && reviewFor(evidence, phone.points)
  return review
    ? {
        ...review,
        trajectory: kind === 'trajectory',
        index: Number.isInteger(index) && review.points[index] ? index : review.index,
      }
    : null
}
