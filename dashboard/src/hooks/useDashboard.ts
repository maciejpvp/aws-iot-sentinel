import { useCallback, useLayoutEffect, useEffectEvent, useEffect, useMemo, useRef, useState } from 'react'
import {
  analyze,
  get,
  manifest,
  lastWeek,
  places,
  cohorts,
  hours,
  overview,
  inspect,
  landmarks,
  coords,
  start,
  hour,
  phones,
  lastPoint,
  type Filter,
  type Cluster,
} from '../lib/release'
import { busiestHour } from '../lib/windows'
import type { Tracks } from '../lib/playback'
import { useCamera } from './useCamera'
import { center, initial, type Hit } from '../lib/map'
import type { Device, Phone, Review, Truth } from '../lib/types'

export type View = 'overview' | 'groups' | 'people' | 'places' | 'flows' | 'links' | 'map' | 'forecast'
export const groupTabs = ['Przegląd', 'Geografia', 'Rytm', 'Porównanie'] as const
export type GroupTab = (typeof groupTabs)[number]
export type Dashboard = ReturnType<typeof useDashboard>
export function useDashboard() {
  const [view, setView] = useState<View>('overview')
  const [left, setLeft] = useState(() => innerWidth >= 960)
  const [now, setNow] = useState(() => busiestHour(overview.Series.slice(lastWeek[0])) + 10 * 60000)
  const [playing, setPlaying] = useState(false)
  const [scrubbing, setScrubbing] = useState(false)
  const [speed, setSpeed] = useState(60)
  const [phone, setPhone] = useState<Phone | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [truth, setTruth] = useState<Truth>([])
  const [compare, setCompare] = useState(false)
  const [dark, setDark] = useState(true)
  const [panel, setPanel] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [filter, setFilter] = useState<Filter>({})
  const [data, setData] = useState(overview)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const { camera, setCamera, moveTo, scrollZoom } = useCamera()
  const slot = Math.floor((now - start) / hour)
  const sampleNow = data.Series[slot]
  const dist = data.Distribution[slot]
  const [interval, setIntervalBounds] = useState<[number, number]>(lastWeek)
  const [lo, hi] = interval
  const first = start + lo * hour,
    last = start + (hi + 1) * hour - 1
  const [tab, setTab] = useState<GroupTab>('Przegląd')
  const [comparison, setComparison] = useState<{ filter: Filter; data: Pick<typeof data, 'Series'> } | null>(
    null,
  )
  const mismatch =
    comparison &&
    (filter.device || comparison.filter.device
      ? 'Pojedynczy telefon daje tylko 0 lub 100%. Porównanie grup wymaga dwóch zbiorowości.'
      : !!cohorts[comparison.filter.cohort ?? '']?.MinAge !== !!cohorts[filter.cohort ?? '']?.MinAge
        ? 'Różne jednostki (osoby i telefony). Wybierz dwie grupy o tej samej jednostce.'
        : null)
  const [loaded, setLoaded] = useState<{ slot: number; rows: Tracks }>()
  const nextTrack = useRef<{ slot: number; rows: Tracks } | null>(null)
  const [person, setPerson] = useState(false)
  const restricted = !!cohorts[filter.cohort ?? '']?.MinAge
  const needsTracks = !!manifest && !restricted && (view === 'map' || !!phone)
  const tracks = useMemo<Tracks>(() => {
    if (!needsTracks || loaded?.slot !== slot) return {}
    if (slot < hi) return loaded.rows
    return Object.fromEntries(
      Object.entries(loaded.rows).map(([id, ps]) => [id, ps.filter(([t]) => t <= last)]),
    )
  }, [needsTracks, loaded, slot, hi, last])
  useLayoutEffect(() => {
    if (!needsTracks || loaded?.slot === slot) return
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
        if (!signal.aborted) setError(true)
      })
    return () => controller.abort()
  }, [needsTracks, slot, loaded?.slot])
  const ahead = needsTracks && slot < hi ? slot + 1 : null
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
  // History holds route inputs only. Playback, date range and pins belong to the workspace.
  const restore = useEffectEvent((state: { view: View; filter: Filter; tab: GroupTab }) => {
    focus(state.filter, undefined, interval, state.view, state.tab)
  })
  useEffect(() => {
    history.replaceState({ view, filter, tab }, '')
    const pop = (e: PopStateEvent) => {
      if (e.state?.view) restore(e.state)
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  useEffect(() => {
    const route = { view, filter, tab }
    if (JSON.stringify(route) === JSON.stringify(history.state)) return
    if (
      history.state?.view === view &&
      history.state.tab === tab &&
      !!history.state.filter.cohort === !!filter.cohort &&
      !!history.state.filter.device === !!filter.device
    )
      history.replaceState(route, '')
    else history.pushState(route, '')
  }, [view, filter, tab])
  const series = useMemo(() => data.Series.slice(lo, hi + 1), [data, lo, hi])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])
  useEffect(() => {
    if (!playing || scrubbing) return
    let frame = 0,
      prev = performance.now()
    function tick(t: number) {
      const dt = t - prev
      if (view !== 'map' && dt < 65) {
        frame = requestAnimationFrame(tick)
        return
      }
      prev = t
      setNow((value) => Math.min(last, value + dt * speed))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, scrubbing, speed, last, view])
  useEffect(() => {
    if (now >= last) setPlaying(false)
  }, [now, last])
  const seek = useCallback(
    (t: number, keepPlaying = false) => {
      if (!keepPlaying) setPlaying(false)
      if (review) {
        setReview(null)
        moveTo(initial)
      }
      setNow(Math.max(first, Math.min(last, t)))
    },
    [first, last, review, moveTo],
  )
  function play() {
    if (playing) return setPlaying(false)
    seek(now >= last ? first : now)
    setPlaying(true)
  }
  async function load<T>(pending: (signal: AbortSignal) => Promise<T>, apply: (result: T) => void) {
    request.current?.abort()
    request.current = new AbortController()
    const { signal } = request.current
    setBusy(true)
    setError(false)
    try {
      const result = await pending(signal)
      if (!signal.aborted) {
        setReview(null)
        apply(result)
      }
    } catch {
      if (!signal.aborted) setError(true)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  const pinRequest = useRef<AbortController | null>(null)
  function pin(next: typeof comparison) {
    pinRequest.current?.abort()
    setComparison(next && { filter: next.filter, data: { Series: next.data.Series } })
    if (next) setExpanded(true)
  }
  async function compareGroup(cohort: string) {
    const ref = phone ? { cohort } : { ...filter, cohort }
    pinRequest.current?.abort()
    pinRequest.current = new AbortController()
    const { signal } = pinRequest.current
    try {
      const data = await analyze(ref, interval, signal)
      if (!signal.aborted) pin({ filter: ref, data })
    } catch {
      if (!signal.aborted) setError(true)
    }
  }
  function selectPhone(next: Device, asPerson = true, range = interval, target: View = 'people') {
    return load(
      (signal) => Promise.all([inspect(next, range, signal), analyze({ device: next.id }, range, signal)]),
      ([p, stats]) => {
        setTab('Przegląd')
        setPlaying(false)
        setView(target)
        changeRange(range)
        setPerson(asPerson)
        setData(stats)
        setFilter({ device: p.id })
        setPhone(p)
        if (innerWidth >= 1180 || !asPerson) setPanel(true)
        moveTo(initial)
      },
    )
  }
  function changeRange(range: [number, number]) {
    if (range !== interval) setScrubbing(false)
    setIntervalBounds(range)
    setNow((t) => Math.max(hours[range[0]], Math.min(hours[range[1]] + hour - 1, t)))
    if (innerWidth < 960) setLeft(false)
    if (innerWidth < 1180) setPanel(false)
  }
  function navigate(target: View) {
    request.current?.abort()
    setBusy(false)
    setError(false)
    if (review) seek(now)
    if (innerWidth < 960) setLeft(false)
    if (innerWidth < 1180) setPanel(false)
    if (phone && (target === 'groups' || target === 'overview')) return focus({}, undefined, interval, target)
    if (target !== view) setTab('Przegląd')
    setView(target)
  }
  function focus(
    next: Filter,
    cluster?: Cluster,
    range = interval,
    target: View = view,
    section = target === view ? tab : 'Przegląd',
  ) {
    if (next.device && next.device !== phone?.id) {
      const device = phones.find((p) => p.id === next.device)
      if (device) return selectPhone(device, true, range, target)
    }
    if (JSON.stringify(next) === JSON.stringify(filter) && range[0] === lo && range[1] === hi) {
      navigate(target)
      setTab(section)
      return
    }
    return load(
      (signal) =>
        Promise.all([
          analyze(next, range, signal),
          range !== interval && phone && next.device === phone.id ? inspect(phone, range, signal) : null,
        ]),
      ([result, detail]) => {
        setTab(section)
        setData(result)
        changeRange(range)
        setView(target)
        setFilter(next)
        if (next.device && phone) {
          if (detail) setPhone(detail)
          return
        }
        setPhone(null)
        if (range !== interval && next === filter) return
        if (!Object.values(next).some(Boolean)) setPanel(false)
        if (next.place) {
          const p = places[next.place]
          moveTo(center([p.Lon, p.Lat], 4))
        } else if (cluster) moveTo({ cx: cluster.X, cy: -cluster.Y, z: cluster.Cells.length > 1 ? 2.3 : 4 })
        else if (next.region && (filter.region !== next.region || filter.cells || phone)) {
          const [, lon, lat] = landmarks.find(([name]) => name === next.region)!
          moveTo(center([lon, lat], 2))
        } else if (!next.region && !next.cells && (filter.cells || filter.region || phone || !next.movement))
          moveTo(initial)
      },
    )
  }
  function sample(item: Review, index = item.index) {
    const point = item.points[index]
    if (!point) return
    setPlaying(false)

    seek(point.measured_ms)
    setTab('Przegląd')
    setView('map')
    setPanel(true)
    setReview({ ...item, index })
    moveTo(center(coords(point), 32))
  }
  function pick(hit: Hit) {
    if (hit.region)
      focus({ ...(phone ? {} : filter), region: filter.region === hit.region ? undefined : hit.region })
    else if (hit.place) focus({ ...(phone ? {} : filter), place: hit.place })
    else if (hit.cluster) focus({ ...(phone ? {} : filter), cells: hit.cluster.Cells }, hit.cluster)
    else if (review && hit.point) sample(review, review.points.indexOf(hit.point))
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
  function zoom(multiplier: number) {
    moveTo({ ...camera, z: Math.min(110, Math.max(0.82, camera.z * multiplier)) })
  }
  return {
    view,
    navigate,
    left,
    setLeft,
    tab,
    setTab,
    person,
    setPerson,
    tracks,
    restricted,
    compareGroup,
    comparison,
    mismatch,
    setComparison: pin,
    lo,
    hi,
    series,
    panel,
    setPanel,
    expanded,
    setExpanded,
    error,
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
    zoom,
    pick,
    slot,
    now,
    playing,
    scrubbing,
    setScrubbing,
    speed,
    setSpeed,
    play,
    seek,
  }
}
