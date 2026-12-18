import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
export type Dashboard = ReturnType<typeof useDashboard>
export function useDashboard() {
  const [view, setView] = useState<View>('overview')
  const [left, setLeft] = useState(() => innerWidth >= 960)
  const [now, setNow] = useState(() => busiestHour(overview.Series.slice(lastWeek[0])) + 10 * 60000)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(60)
  const [phone, setPhone] = useState<Phone | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [truth, setTruth] = useState<Truth>([])
  const [compare, setCompare] = useState(false)
  const [dark, setDark] = useState(true)
  const [panel, setPanel] = useState(() => innerWidth >= 1180)
  const [expanded, setExpanded] = useState(true)
  const [filter, setFilter] = useState<Filter>({})
  const [data, setData] = useState(overview)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const request = useRef(0)
  const { camera, setCamera, moveTo, scrollZoom } = useCamera()
  const slot = Math.floor((now - start) / hour)
  const sampleNow = data.Series[slot]
  const dist = data.Distribution[slot]
  const [interval, setIntervalBounds] = useState<[number, number]>(lastWeek)
  const [lo, hi] = interval
  const first = start + lo * hour,
    last = start + (hi + 1) * hour - 1
  const [history, setHistory] = useState<
    {
      camera: typeof camera
      view: View
      filter: Filter
      range: [number, number]
      time: number
      person: boolean
      phone: Phone | null
      data: typeof data
    }[]
  >([])
  const [comparison, setComparison] = useState<{ filter: Filter; data: typeof data } | null>(null)
  const [loaded, setLoaded] = useState<{ slot: number; rows: Tracks }>()
  const nextTrack = useRef<{ slot: number; rows: Tracks } | null>(null)
  const [person, setPerson] = useState(false)
  const restricted = !!cohorts[filter.cohort ?? '']?.MinAge
  const needsTracks = !!manifest && !restricted && (view === 'map' || !!phone)
  const tracks = useMemo<Tracks>(() => {
    if (!needsTracks || loaded?.slot !== slot) return {}
    if (slot < hi) return loaded.rows
    return Object.fromEntries(Object.entries(loaded.rows).map(([id, ps]) =>
      [id, ps.filter(([t]) => t <= last)]))
  }, [needsTracks, loaded, slot, hi, last])
  useEffect(() => {
    if (!needsTracks) return
    const controller = new AbortController()
    const { signal } = controller
    if (nextTrack.current?.slot === slot) setLoaded(nextTrack.current)
    else get<Tracks>('tracks/' + hours[slot], signal)
      .then((rows) => { if (!signal.aborted) setLoaded({ slot, rows }) })
      .catch(() => { if (!signal.aborted) setError(true) })
    if (slot < hi) get<Tracks>('tracks/' + hours[slot + 1], signal)
      .then((rows) => { if (!signal.aborted) nextTrack.current = { slot: slot + 1, rows } })
      .catch(() => {})
    return () => controller.abort()
  }, [needsTracks, slot, hi])
  function remember() {
    setHistory((prev) => [
      ...prev.slice(-19),
      { camera, view, filter, range: interval, time: now, person, phone, data },
    ])
  }
  function restore(index: number) {
    const prev = history[index]
    if (!prev) return
    ++request.current
    setBusy(false)
    setError(false)
    setPlaying(false)
    setReview(null)
    setHistory(history.slice(0, index))
    setView(prev.view)
    setPerson(prev.person)
    setPhone(prev.phone)
    setFilter(prev.filter)
    setData(prev.data)
    setNow(prev.time)
    setIntervalBounds(prev.range)
    moveTo(prev.camera)
  }
  const series = useMemo(() => data.Series.slice(lo, hi + 1), [data, lo, hi])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])
  useEffect(() => {
    if (!playing) return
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
  }, [playing, speed, last, view])
  useEffect(() => {
    if (now >= last) setPlaying(false)
  }, [now, last])
  const seek = useCallback((t: number) => {
    setPlaying(false)
    if (review) {
      setReview(null)
      moveTo(initial)
    }
    setNow(Math.max(first, Math.min(last, t)))
  }, [first, last, review, moveTo])
  function play() {
    if (playing) return setPlaying(false)
    seek(now >= last ? first : now)
    setPlaying(true)
  }
  async function load<T>(pending: Promise<T>, apply: (result: T) => void) {
    const id = ++request.current
    setBusy(true)
    setError(false)
    setPlaying(false)
    try {
      const result = await pending
      if (id === request.current) {
        setReview(null)
        apply(result)
      }
    } catch {
      if (id === request.current) setError(true)
    } finally {
      if (id === request.current) setBusy(false)
    }
  }
  function compareGroup(cohort: string) {
    const ref = phone ? { cohort } : { ...filter, cohort }
    return load(analyze(ref, interval), (data) => {
      setComparison({ filter: ref, data })
      setExpanded(true)
    })
  }
  function selectPhone(next: Device, asPerson = true, range = interval, target: View = 'people') {
    return load(Promise.all([inspect(next, range), analyze({ device: next.id }, range)]), ([p, stats]) => {
      remember()
      setView(target)
      changeRange(range)
      setPerson(asPerson)
      setData(stats)
      setFilter({ device: p.id })
      setPhone(p)
      if (innerWidth >= 1180 || !asPerson) setPanel(true)
      moveTo(initial)
    })
  }
  function changeRange(range: [number, number]) {
    setIntervalBounds(range)
    setNow((t) => Math.max(hours[range[0]], Math.min(hours[range[1]] + hour - 1, t)))
    if (innerWidth < 960) setLeft(false)
    if (innerWidth < 1180) setPanel(false)
  }
  function navigate(target: View) {
    ++request.current
    setBusy(false)
    if (review) seek(now)
    if (innerWidth < 960) setLeft(false)
    if (innerWidth < 1180) setPanel(false)
    if (phone && target === 'groups') {
      setComparison({ filter, data })
      return focus({}, undefined, interval, target)
    }
    if (phone && target === 'overview') return focus({}, undefined, interval, target)
    if (target !== view) remember()
    setView(target)
  }
  function focus(next: Filter, cluster?: Cluster, range = interval, target: View = view) {
    if (next.device && next.device !== phone?.id) {
      const device = phones.find((p) => p.id === next.device)
      if (device) return selectPhone(device, true, range, target)
    }
    const update = range !== interval && phone && next.device === phone.id ? inspect(phone, range) : null
    return load(Promise.all([analyze(next, range), update]), ([result, detail]) => {
      remember()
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
      if (innerWidth >= 1180) setPanel(true)
      if (next.place) {
        const p = places[next.place]
        moveTo(center([p.Lon, p.Lat], 4))
      } else if (cluster) moveTo({ cx: cluster.X, cy: -cluster.Y, z: cluster.Cells.length > 1 ? 2.3 : 4 })
      else if (next.region && (filter.region !== next.region || filter.cells || phone)) {
        const [, lon, lat] = landmarks.find(([name]) => name === next.region)!
        moveTo(center([lon, lat], 2))
      } else if (!next.region && !next.cells && (filter.cells || filter.region || phone || !next.movement))
        moveTo(initial)
    })
  }
  function sample(item: Review, index = item.index) {
    const point = item.points[index]
    if (!point) return
    setPlaying(false)

    seek(point.measured_ms)
    if (view !== 'map') remember()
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
    history,
    restore,
    person,
    setPerson,
    tracks,
    restricted,
    compareGroup,
    comparison,
    setComparison,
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
    speed,
    setSpeed,
    play,
    seek,
  }
}
