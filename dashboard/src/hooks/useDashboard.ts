import { sharedHours } from '../lib/groupStats'
import { areaView } from '../lib/zoom'
import { useLocation, useNavigationType } from 'react-router'
import { dashboardPath, paths, patchQuery, slugs, type View } from '../routes'
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react'
import {
  workspace,
  get,
  manifest,
  lastWeek,
  places,
  cohorts,
  hours,
  landmarks,
  coords,
  start,
  hour,
  phones,
  lastPoint,
  type Filter,
  type Cluster,
} from '../lib/release'
import { layers, allowedLayer, detailZoom, needsGps, spatialRows, type Layer } from '../lib/spatial'
import { useRoute } from './useRoute'
import { evidence, personPath, type loadAnalysis } from '../lib/navigation'
import { busiestHour } from '../lib/windows'
import type { Tracks } from '../lib/playback'
import { sections as viewSections } from '../components/Sections'
import { matchingTrips, tripPoints, type TripFilter } from '../lib/trips'
import { useGroups } from './useGroups'
import { useCamera } from './useCamera'
import { center, initial, tripCamera, type Hit } from '../lib/map'
import type { Device, Review, Truth } from '../lib/types'

export const groupTabs = ['Grupy', 'Statystyki', 'Kreator grup', 'Porównanie'] as const
export type GroupTab = (typeof groupTabs)[number]
export type Dashboard = ReturnType<typeof useDashboard>
export function useDashboard({
  overview,
  discovery,
  filter,
  interval,
  data: population,
  phone,
}: Awaited<ReturnType<typeof loadAnalysis>>) {
  const initialTime = useMemo(() => busiestHour(overview.Series.slice(lastWeek[0])) + 600000, [overview])
  const { view, params, query, key, busy, update, go, pathname } = useRoute()
  const location = useLocation()
  const action = useNavigationType()
  const [left, setLeft] = useState(() => innerWidth >= 960)
  const [playhead, setPlayhead] = useState<number>()
  const playing = playhead !== undefined
  const [scrubbing, setScrubbing] = useState(false)
  const speed = [1, 10, 60, 300, 1800, 7200].find((x) => x === Number(query.get('speed'))) ?? 60
  const [truth, setTruth] = useState<Truth>([])
  const [compare, setCompare] = useState(false)
  const [dark, setDark] = useState(true)
  const expanded = query.has('chart')
  const [trackRetry, setTrackRetry] = useState(0)
  const [trackError, setTrackError] = useState<number>()
  const [lo, hi] = interval
  const tab = groupTabs.find((t) => slugs[t] === params.tab) ?? 'Grupy'
  const groups = useGroups(
    view === 'groups' && !discovery.discovered ? tab : '',
    lo,
    hi,
    filter,
    query,
    params,
    update,
  )
  const groupView =
    !discovery.discovered && view === 'groups' && (tab === 'Statystyki' || tab === 'Porównanie')
  const deviceGroup = groupView && !groups.semantic
  const summary = groups.reports?.[0]?.Overview
  const deviceReport = groups.results?.[0]
  const data = summary ?? population
  const second = groups.reports?.[1]?.Overview
  const [series, comparison] = useMemo(() => {
    if (deviceGroup && deviceReport) return [deviceReport.Series, groups.results?.[1]?.Series]
    const first = data.Series.slice(lo, hi + 1)
    if (!second) return [first]
    const other = second.Series.slice(lo, hi + 1)
    return [sharedHours(first, other), sharedHours(other, first)]
  }, [deviceGroup, deviceReport, groups.results, data, second, lo, hi])
  const restricted = groupView || !!cohorts[filter.cohort ?? '']?.MinAge
  const rawLayer = params.layer ?? query.get('layer') ?? ''
  const layer = allowedLayer(
    Object.hasOwn(layers, rawLayer) ? (rawLayer as Layer) : 'regions',
    restricted,
    !!manifest,
  )
  const flows = !restricted && !phone && query.has('flows')
  const poi = !restricted && !phone && query.has('poi')
  const [hover, setHover] = useState<string>()
  const selection = query.get('selected')
  const [conflict, setConflict] = useState<{ message: string; proceed: () => void }>()
  const origin = useRef<HTMLElement | null>(null)
  const { camera, setCamera, moveTo, scrollZoom } = useCamera()
  const first = start + lo * hour,
    last = start + (hi + 1) * hour - 1
  const sampleIndex = Number(query.get('sample') ?? -1)
  const review = useMemo(
    () =>
      phone && params.itemId && (params.kind === 'evidence' || params.kind === 'trajectory')
        ? evidence(phone, params.kind, params.itemId, sampleIndex)
        : null,
    [phone, params.kind, params.itemId, sampleIndex],
  )
  const now =
    playhead ??
    Math.max(
      first,
      Math.min(last, review?.points[review.index].measured_ms ?? (Number(query.get('time')) || initialTime)),
    )
  const slot = Math.floor((now - start) / hour)
  const sampleNow = deviceGroup && deviceReport ? deviceReport.Series[slot - lo] : data.Series[slot]
  const dist = data.Distribution[slot]
  const [loaded, setLoaded] = useState<{ slot: number; rows: Tracks }>()
  const nextTrack = useRef<{ slot: number; rows: Tracks } | null>(null)
  const person = !!phone && query.get('as') !== 'device'
  const inspector =
    ['Telefon', 'Miejsca', 'Trasy', 'Więcej'].find((t) => slugs[t] === query.get('inspect')) ?? 'Telefon'
  const direction = useMemo(
    () =>
      query.has('source') && query.has('target')
        ? { origin: query.get('source')!, destination: query.get('target')! }
        : undefined,
    [query],
  )
  const tripPage = Math.max(0, Math.floor(Number(query.get('page')) || 1) - 1)
  const tripMetric = query.get('measure') === 'distance' ? 'Dystans' : 'Czas'
  const tripFilter = useMemo<TripFilter | undefined>(
    () =>
      !phone || !params.itemId
        ? undefined
        : params.kind === 'trips'
          ? { trip: params.itemId }
          : params.kind === 'routes' && params.destination
            ? { origin: params.itemId, destination: params.destination }
            : undefined,
    [phone, params.itemId, params.kind, params.destination],
  )
  const sections = viewSections(view, !!phone, restricted, !!manifest)
  const activeTab = params.stayId ? 'places' : (params.tab ?? (pathname === '/people/hour' ? 'hour' : ''))
  const section = sections.find((t) => slugs[t] === activeTab) ?? sections[0] ?? ''
  const spatial = view === 'map' || (['overview', 'places'].includes(view) && section === sections[0])
  const tripLines = useMemo(
    () =>
      phone && tripFilter
        ? matchingTrips(phone.events, tripFilter, first, last + 1).map((t) => tripPoints(phone.points, t))
        : undefined,
    [phone, tripFilter, first, last],
  )
  const rows = useMemo(() => {
    if (!groupView) return spatialRows(data, slot, restricted, layer)
    const regions = summary?.Regions ?? deviceReport?.Regions ?? {}
    return spatialRows({ Regions: regions, Distribution: [] }, 0, true, 'regions').filter(
      (row) => row.name !== 'Pozostałe rejony',
    )
  }, [data, slot, restricted, layer, groupView, deviceReport, summary])
  const selected = rows.find((row) => row.id === selection)
  const panel = !!review || !!selected || query.has('inspect')
  const canExplore = !!manifest && !restricted && !phone && spatial && layer === 'regions'
  const detailArea =
    canExplore && landmarks.some(([name]) => name === query.get('area'))
      ? (query.get('area') ?? undefined)
      : undefined
  useLayoutEffect(() => {
    if (detailArea) {
      const fit = areaView(dist.Cells, detailArea, workspace.side)
      if (fit && (camera.area !== detailArea || camera.z < detailZoom)) setCamera(fit)
    } else if (camera.area) setCamera(initial)
  }, [detailArea])
  useEffect(() => {
    if (!canExplore || busy) return
    const area = camera.z >= detailZoom ? camera.area : undefined
    if (area === detailArea) return
    const timer = setTimeout(() => update({ area }, undefined, true), 180)
    return () => clearTimeout(timer)
  }, [camera, canExplore, detailArea, key, busy])
  const needsTracks =
    !busy &&
    needsGps(
      !!manifest,
      restricted,
      layer,
      spatial,
      !!phone && !tripFilter && ((panel && !selected && inspector === 'Telefon') || view === 'map'),
      !!detailArea,
    )
  const weekly = view === 'groups' && groups.weekly
  const periodOnly =
    discovery.discovered ||
    discovery.missing ||
    (view === 'groups' &&
      (tab === 'Grupy' ||
        (groupView && !weekly && ((!summary && !deviceReport) || (tab === 'Porównanie' && !comparison))))) ||
    !!tripFilter ||
    view === 'flows' ||
    (restricted && ['map', 'places'].includes(view)) ||
    (view === 'people' &&
      !!phone &&
      section !== 'Prognozy' &&
      !(panel && (inspector === 'Telefon' || inspector === 'Więcej')))
  useLayoutEffect(() => {
    setHover(undefined)
    setConflict(undefined)
    if (action === 'POP') {
      setPlayhead(undefined)
      if (innerWidth < 960) setLeft(false)
    }
  }, [key])
  useEffect(() => {
    if (!playing) return
    if (weekly || periodOnly) seek(now)
    else if (Number(query.get('time')) < hours[slot] || Number(query.get('time')) >= hours[slot] + hour)
      update({ time: Math.floor(now) }, undefined, true)
  }, [weekly, periodOnly, slot, playing])
  function sectionPath(target: View, name?: string, device?: Device | null) {
    if (target === 'people' && device)
      return '/people/' + personPath(device) + '/' + (slugs[name ?? ''] ?? 'summary')
    if (!name || !slugs[name]) return paths[target]
    return (target === 'overview' ? '/overview' : paths[target]) + '/' + slugs[name]
  }
  function showSection(next: string) {
    if (next === section) return
    update(
      { page: undefined, category: undefined, selected: undefined },
      sectionPath(view === 'map' && phone ? 'people' : view, next, phone),
    )
  }
  function showTrips(next?: TripFilter) {
    if (!phone) return
    setPlayhead(undefined)
    const base = '/map/people/' + personPath(phone)
    const path = !next
      ? '/map'
      : 'trip' in next
        ? base + '/trips/' + encodeURIComponent(next.trip)
        : base + '/routes/' + encodeURIComponent(next.origin) + '/' + encodeURIComponent(next.destination)
    update({ inspect: undefined, selected: undefined, sample: undefined, device: phone.id }, path)
    if (!next) setCamera(initial)
  }
  function closePanel() {
    if (review) {
      if (location.state?.evidence) void go(-1)
      else if (phone)
        update({ sample: undefined, inspect: undefined }, sectionPath('people', 'Przejazdy', phone))
      return
    }
    update({ inspect: undefined, selected: undefined })
    origin.current?.focus({ preventScroll: true })
    origin.current = null
  }
  function choose(id: string) {
    origin.current = document.activeElement as HTMLElement
    update({ selected: id, inspect: undefined, time: Math.floor(now) })
    if (innerWidth < 960) setLeft(false)
  }
  function changeLayer(next: Layer) {
    if (next === layer) return
    const allowed = allowedLayer(next, restricted, !!manifest)
    update(
      {
        episode: undefined,
        layer: view === 'map' ? undefined : allowed,
        selected: undefined,
        inspect: undefined,
        area: undefined,
      },
      view === 'map' ? '/map/' + allowed : undefined,
    )
  }
  const tracks = useMemo<Tracks>(() => {
    if (!needsTracks || loaded?.slot !== slot) return {}
    const episode = discovery.episode
    const rows =
      discovery.useGroup && discovery.group
        ? Object.fromEntries(
            Object.entries(loaded.rows).filter(
              ([id]) =>
                (!episode || id === episode.phone_a || id === episode.phone_b) &&
                discovery.group!.members.includes(workspace.devices[id]?.Owner.id ?? id),
            ),
          )
        : loaded.rows
    if (slot < hi) return rows
    return Object.fromEntries(Object.entries(rows).map(([id, ps]) => [id, ps.filter(([t]) => t <= last)]))
  }, [needsTracks, loaded, slot, hi, last, discovery])
  useLayoutEffect(() => {
    setTrackError(undefined)
    if (!needsTracks) {
      nextTrack.current = null
      setLoaded(undefined)
      return
    }
    if (loaded?.slot === slot) return
    if (nextTrack.current?.slot === slot) {
      setLoaded(nextTrack.current)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    get<Tracks>('tracks/' + hours[slot], signal)
      .then((rows) => {
        if (!signal.aborted) setLoaded({ slot, rows })
      })
      .catch(() => {
        if (!signal.aborted) setTrackError(slot)
      })
    return () => controller.abort()
  }, [needsTracks, slot, loaded?.slot, trackRetry])
  const ahead = needsTracks && !detailArea && slot < hi ? slot + 1 : null
  useEffect(() => {
    if (ahead == null || nextTrack.current?.slot === ahead) return
    const controller = new AbortController()
    const { signal } = controller
    get<Tracks>('tracks/' + hours[ahead], signal)
      .then((rows) => {
        if (!signal.aborted) nextTrack.current = { slot: ahead, rows }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [ahead])
  const scroll = useRef(new Map<string, number[]>())
  useLayoutEffect(() => {
    const elements = ['.content', '.ranking', '.details'].map((s) => document.querySelector(s))
    const saved = scroll.current.get(key)
    if (saved) elements.forEach((el, i) => el?.scrollTo(0, saved[i]))
    return () => {
      scroll.current.set(
        key,
        elements.map((el) => el?.scrollTop ?? 0),
      )
    }
  }, [key])
  useLayoutEffect(() => {
    if (detailArea) return
    if (review) setCamera(center(coords(review.points[review.index]), 32))
    else if (tripLines) setCamera(tripCamera(tripLines))
    else if (filter.place) {
      const p = places[filter.place]
      setCamera(center([p.Lon, p.Lat], 4))
    } else if (filter.region) {
      const r = landmarks.find(([n]) => n === filter.region)
      if (r) setCamera(center([r[1], r[2]], 2))
    } else setCamera(initial)
  }, [phone?.id, filter.place, filter.region, tripLines, review])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])
  useEffect(() => {
    if (!playing || scrubbing) return
    let frame = 0,
      prev = performance.now()
    function tick(t: number) {
      const dt = t - prev
      if (view === 'map' || dt >= 65) {
        prev = t
        setPlayhead((value) => (value === undefined ? undefined : Math.min(last, value + dt * speed)))
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, scrubbing, speed, last, view])
  useEffect(() => {
    if (playing && now >= last) seek(last)
  }, [now, last, playing])
  function seek(t: number, keepPlaying = false) {
    const time = Math.floor(Math.max(first, Math.min(last, t)))
    setPlayhead(keepPlaying && playing ? time : undefined)
    update(
      {
        time,
        sample: undefined,
        selected:
          selected?.cluster && Math.floor((time - start) / hour) !== slot
            ? undefined
            : (selection ?? undefined),
      },
      review ? '/map' : undefined,
      keepPlaying,
    )
  }
  function play() {
    if (playing) return seek(now)
    if (review) seek(now)
    setPlayhead(now >= last ? first : now)
  }
  function selectPhone(next: Device, asPerson = true, range = interval, target: View = 'people') {
    if (!phone && Object.values(filter).some(Boolean)) {
      setConflict({
        message: 'Profil telefonu dotyczy całego wybranego okresu. Otwarcie profilu usunie filtry populacji.',
        proceed: () => focus({ device: next.id }, undefined, range, target, 'Grupy', { asPerson }),
      })
      return
    }
    return focus({ device: next.id }, undefined, range, target, 'Grupy', { asPerson })
  }
  function viewPath(target: View) {
    if (target === 'groups' && view === 'groups') return paths.groups
    if (target === view && !review && !tripFilter) return pathname
    if (target === 'map' && layer !== 'regions') return '/map/' + layer
    return sectionPath(target, undefined, phone)
  }
  function viewPatch(target: View) {
    if (target === 'groups')
      return {
        discovery_id: undefined,
        compare_group: undefined,
        device: undefined,
        selected: undefined,
        inspect: undefined,
        q: undefined,
        chart: undefined,
        metric: undefined,
        part: undefined,
        full: undefined,
      }
    if (target === view && !review && !tripFilter) return {}
    const keep = spatial && ['map', 'places', 'overview'].includes(target)
    const device = target === 'overview' ? null : phone
    return {
      episode: undefined,
      device: device?.id,
      as: device && !person ? 'device' : undefined,
      selected: keep ? (selection ?? undefined) : undefined,
      inspect: device && panel && innerWidth >= 1180 ? slugs[inspector] : undefined,
      layer: target !== 'map' && layer !== 'regions' ? layer : undefined,
      sample: undefined,
      page: undefined,
      category: undefined,
      q: undefined,
    }
  }
  function href(target: View) {
    const q = new URLSearchParams(query)
    patchQuery(q, viewPatch(target))
    return viewPath(target) + (q.size ? '?' + q : '')
  }
  function navigate(target: View, mapLayer?: Layer) {
    if (phone && (target === 'groups' || target === 'overview')) {
      setConflict({
        message: 'Ten widok dotyczy populacji. Przejście zakończy analizę telefonu i zachowa okres.',
        proceed: () => focus({}, undefined, interval, target),
      })
      return
    }
    if (innerWidth < 960) setLeft(false)
    update(viewPatch(target), mapLayer ? '/map/' + mapLayer : viewPath(target))
    if (tripFilter) setCamera(initial)
  }
  function focus(
    next: Filter,
    cluster?: Cluster,
    range = interval,
    target: View = view,
    groupTab = target === view ? tab : 'Grupy',
    options: { asPerson?: boolean; layer?: Layer; subsection?: string } = {},
  ) {
    setPlayhead(undefined)
    const device = phones.find((p) => p.id === next.device)
    const same = phone?.id === device?.id && target === view
    const mapped = same && tripFilter
    const age = !!cohorts[next.cohort ?? '']?.MinAge
    const nextLayer = allowedLayer(options.layer ?? (device ? 'regions' : layer), age, !!manifest)
    const name = options.subsection ?? (same ? section : '')
    const path =
      same && params.stayId && options.subsection === undefined
        ? pathname
        : target === 'groups'
          ? discovery.discovered
            ? pathname
            : groups.path(groupTab, same ? params.groupId : undefined)
          : target === 'map'
            ? mapped
              ? pathname
              : '/map/' + nextLayer
            : sectionPath(target, name, device)
    const asPerson = options.asPerson ?? person
    update(
      {
        ...(device && discovery.group && !discovery.group.members.includes(device.owner.id ?? device.id)
          ? { discovery_id: undefined }
          : {}),
        region: next.region,
        cohort: next.cohort,
        movement: next.movement,
        origin: next.origin,
        place: next.place,
        cell: next.cells,
        device: device?.id,
        from: hours[range[0]],
        until: hours[range[1]] + hour,
        time: Math.floor(Math.max(hours[range[0]], Math.min(now, hours[range[1]] + hour - 1))),
        as: device && !asPerson ? 'device' : undefined,
        inspect:
          device && !mapped && (innerWidth >= 1180 || !asPerson)
            ? slugs[same ? inspector : 'Telefon']
            : undefined,
        selected: undefined,
        area: undefined,
        sample: undefined,
        page: undefined,
        measure: undefined,
        layer: target !== 'map' && nextLayer !== 'regions' ? nextLayer : undefined,
        source: same ? direction?.origin : undefined,
        target: same ? direction?.destination : undefined,
        poi: !age && !device && (poi || !!next.place),
        flows: !age && !device && flows,
        q: undefined,
      },
      path,
    )
    if (innerWidth < 960) setLeft(false)
    if (cluster) moveTo({ cx: cluster.X, cy: -cluster.Y, z: cluster.Cells.length > 1 ? 2.3 : 4 })
  }
  function reset() {
    setPlayhead(undefined)
    setConflict(undefined)
    setCamera(initial)
    void go('/')
    document.querySelector('.content')?.scrollTo(0, 0)
    document.querySelector('.ranking')?.scrollTo(0, 0)
  }
  function applyFilter(patch: Filter, target = view) {
    const run = () => focus({ ...filter, device: undefined, ...patch }, undefined, interval, target)
    if (phone)
      setConflict({
        message: 'Filtry populacji wymagają zamknięcia profilu telefonu. Okres zostanie zachowany.',
        proceed: run,
      })
    else run()
  }
  function sample(item: Review, index = item.index) {
    const point = item.points[index]
    if (!phone || !point) return
    setPlayhead(undefined)
    const path =
      '/map/people/' +
      personPath(phone) +
      (item.trajectory ? '/trajectory/' : '/evidence/') +
      encodeURIComponent(item.source_id)
    update(
      { device: phone.id, time: point.measured_ms, sample: index, selected: undefined, inspect: 'phone' },
      path,
      !!review,
      { evidence: !!location.state?.evidence || !review },
    )
  }
  function pick(hit: Hit) {
    if (hit.place) applyFilter({ place: hit.place })
    else if (review && hit.point) sample(review, review.points.indexOf(hit.point))
    else if (hit.cluster || hit.region) choose(hit.id)
  }
  function visit(t: number) {
    navigate('map')
    seek(t)
    const point = phone && lastPoint(phone, t)
    if (point) moveTo(center(coords(point), 3))
  }
  function loadTruth(data: Truth) {
    setTruth(data)
    setCompare(true)
    selectPhone(phones.find((p) => p.id === data[0].phone_id)!)
  }
  return {
    overview,
    discovery,
    query,
    params,
    update,
    href,
    currentURL: pathname + location.search,
    restoreURL: (url: string) => {
      setPlayhead(undefined)
      if (innerWidth < 960) setLeft(false)
      void go(dashboardPath(url))
    },
    view,
    sections,
    section,
    showSection,
    inspector,
    setInspector: (item: string) => update({ inspect: slugs[item] }),
    direction,
    setDirection: (filter: TripFilter) => {
      if ('origin' in filter) update({ page: undefined, source: filter.origin, target: filter.destination })
    },
    tripFilter,
    tripLines,
    tripPage,
    setTripPage: (n: number) => update({ page: n + 1 }),
    tripMetric,
    setTripMetric: (m: string) => update({ measure: m === 'Czas' ? undefined : 'distance' }),
    showTrips,
    navigate,
    left,
    setLeft,
    tab,
    setTab: (t: GroupTab, id?: string) =>
      update(
        {
          part: undefined,
          full: undefined,
          selected: undefined,
          inspect: undefined,
          metric: undefined,
          chart: undefined,
          q: undefined,
        },
        groups.path(t, id),
      ),
    person,
    setPerson: (value: boolean) => update({ as: value ? undefined : 'device' }),
    tracks,
    restricted,
    groups,
    deviceGroup,
    comparison,
    lo,
    hi,
    series,
    panel,
    setPanel: (open: boolean) => update({ inspect: open ? slugs[inspector] : undefined }),
    expanded,
    setExpanded: (value: boolean) => update({ chart: value ? (query.get('chart') ?? 'line') : undefined }),
    error: needsTracks && trackError === slot ? () => setTrackRetry((n) => n + 1) : null,
    loadingTracks: needsTracks && loaded?.slot !== slot && trackError !== slot,
    weekly,
    periodOnly,
    layer,
    changeLayer,
    rows,
    selected,
    choose,
    hover,
    setHover,
    flows,
    setFlows: (flows: boolean) => update({ flows }),
    poi,
    setPoi: (poi: boolean) => update({ poi }),
    reset,
    closePanel,
    applyFilter,
    conflict,
    setConflict,
    busy,
    data,
    filter,
    dist,
    sampleNow,
    focus,
    phone,
    selectPhone,
    review,
    sample,
    visit,
    truth,
    compare,
    setCompare,
    loadTruth,
    dark,
    setDark,
    camera,
    setCamera,
    moveTo,
    scrollZoom,
    canExplore,
    detailArea,
    pick,
    slot,
    now,
    playing,
    scrubbing,
    setScrubbing,
    speed,
    setSpeed: (speed: number) => update({ speed }),
    play,
    seek,
  }
}
