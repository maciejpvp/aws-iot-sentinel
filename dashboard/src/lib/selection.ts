import type { Evidence, Manifest, Point, Review, Truth } from './types'

export function lowerBound(samples: Point[], t: number) {
  let lo = 0,
    hi = samples.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (samples[mid].measured_ms < t) lo = mid + 1
    else hi = mid
  }
  return lo
}
export function reviewFor(evidence: Evidence, samples: Point[]): Review | null {
  const points = samples.slice(
    lowerBound(samples, evidence.review_start_ms),
    lowerBound(samples, evidence.review_end_ms),
  )
  if (!points.length) return null
  return {
    ...evidence,
    points,
    index: Math.max(
      0,
      points.findIndex((p) => p.measured_ms >= evidence.end_ms),
    ),
  }
}

export function parseTruth(text: string, manifest: Manifest): Truth {
  const obj = JSON.parse(text)
  const ids = new Set(manifest.days.at(-1)!.phones.map((p) => p.phone_id))
  if (
    obj?.run_id !== manifest.run_id ||
    obj.release_id !== manifest.release_id ||
    !Array.isArray(obj.places) ||
    !obj.places.length ||
    !obj.places.every(
      (p: Truth[number]) =>
        ids.has(p?.phone_id) &&
        Number.isFinite(p.lat_deg) &&
        Number.isFinite(p.lon_deg) &&
        Math.abs(p.lat_deg) <= 90 &&
        Math.abs(p.lon_deg) <= 180,
    )
  )
    throw Error('Nieprawidłowy plik lub inne wydanie.')
  return obj.places
}
