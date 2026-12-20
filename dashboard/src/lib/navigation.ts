import { layers } from './spatial'
import { replace, type LoaderFunctionArgs } from 'react-router'
import {
  analyze,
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
  if (params.mode && !['devices', 'population'].includes(params.mode)) throw replace('/')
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
  const [data, phone] = await Promise.all([
    !Object.keys(filter).length && interval[0] === lastWeek[0] && interval[1] === lastWeek[1]
      ? overview
      : analyze(filter, interval, request.signal),
    device ? inspect(device, interval, request.signal) : null,
  ])
  return { overview, data, phone, filter, interval }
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
