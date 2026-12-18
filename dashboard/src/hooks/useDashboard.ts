import { useEffect, useState } from 'react'
import { city, coords, start, end, hour, phones, lastPoint } from '../lib/release'
import { useCamera } from './useCamera'
import { center, initial, type Hit } from '../lib/map'
import type { Mode, Phone, Review, Truth } from '../lib/types'

export type Dashboard = ReturnType<typeof useDashboard>
export function useDashboard() {
  const [now, setNow] = useState(start + 8 * hour + 18 * 60000)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(60)
  const [mode, setMode] = useState<Mode>('traces')
  const [phone, setPhone] = useState(phones.find((p) => p.id === 'p017') ?? phones[0])
  const [cell, setCell] = useState<string | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [truth, setTruth] = useState<Truth>([])
  const [compare, setCompare] = useState(false)
  const [dark, setDark] = useState(true)
  const { camera, setCamera, moveTo } = useCamera()
  const slot = Math.floor((now - start) / hour)
  const last = end - 15000

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => setNow((t) => Math.min(last, t + speed * 250)), 250)
    return () => clearInterval(id)
  }, [playing, speed, last])
  useEffect(() => {
    if (now >= last) setPlaying(false)
  }, [now, last])

  function seek(t: number) {
    setPlaying(false)
    if (review) {
      setReview(null)
      moveTo(initial)
    }
    setNow(Math.max(start, Math.min(last, t)))
  }
  function play() {
    if (playing) {
      setPlaying(false)
      return
    }
    seek(now >= last ? start : now)
    setPlaying(true)
  }
  function changeMode(next: Mode) {
    setPlaying(false)
    setMode(next)
    setCell(null)
    setReview(null)
    if (review || cell) moveTo(initial)
  }
  function selectPhone(next: Phone) {
    changeMode('device')
    setPhone(next)
  }
  function selectCell(id: string) {
    changeMode(mode === 'forecast' ? 'forecast' : 'density')
    setCell(id)
    moveTo(center(city.cells[id], 3.7))
  }
  function sample(item: Review, index = item.index) {
    const point = item.points[index]
    if (!point) return
    setPlaying(false)
    setReview({ ...item, index })
    setNow(point.measured_ms)
    moveTo(center(coords(point), 32))
  }
  function pick(hit: Hit) {
    if (mode === 'density' || mode === 'forecast') {
      selectCell(hit.id)
      return
    }
    if (review && hit.point) {
      sample(review, review.points.indexOf(hit.point))
      return
    }
    const selected = phones.find((p) => p.id === hit.id)
    if (selected) selectPhone(selected)
  }
  function visit(t: number) {
    seek(t)
    const point = lastPoint(phone, t)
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
    mode,
    changeMode,
    phone,
    selectPhone,
    cell,
    selectCell,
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
