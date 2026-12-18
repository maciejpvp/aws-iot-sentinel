export type Coord = [number, number]
export type Location = { lon_deg: number; lat_deg: number }
export type Point = Location & { measured_ms: number; available_ms: number; accuracy_m: number }
export type PhoneRef = { phone_id: string; profile: string; events: string; gps_hours: { path: string }[] }
export type Manifest = {
  run_id: string
  release_id: string
  timezone: string
  rules_version: string
  clean_rows: number
  from_local_date: string
  basemap: string
  population: string
  predictions: string
  attribution: string
  days: { local_date: string; city: string; phones: PhoneRef[]; as_of_ms: number }[]
}
export type City = { start_ms: number; end_ms: number; cells: Record<string, Coord>; cell_size_m: number }
export type Geography = {
  features: {
    properties: { name?: string; kind: string }
    geometry: { type: 'Polygon'; coordinates: Coord[][] } | { type: 'LineString'; coordinates: Coord[] }
  }[]
}
export type Activity = {
  hour_ms: number
  cell_id: string
  observed_phones_in_area: number
  unique_phones: number
  device_minutes: number
}
export type Prediction = {
  hour_ms: number
  cell_id: string
  status: string
  predicted_device_minutes: number | null
}
export type Metrics = {
  model: string
  mae: number | null
  baseline_mae: number | null
  top1: number | null
  top3: number | null
  answers: number
  cases: number
}
export type Claim = { place_id: string; status: string; eligible_days: number; score: number }
export type Profile = {
  evidence_path: string
  home?: Claim
  work?: Claim
  places: (Location & { place_id: string })[]
  rhythm: { weekend: boolean; anchor_min: number; p10_min: number; p90_min: number }[]
  predictions: {
    decision_ms: number
    rank: number
    candidate_id: string
    share: number
    sample_count: number
  }[]
}
export type Interval = { start_ms: number; end_ms: number }
export type Events = {
  trips: (Interval & { origin: string; destination: string; from_visit_id: string; distance_m: number })[]
  pairs: { phone_a: string; phone_b: string; together_s: number; moving_s: number; episodes: number }[]
  encounters: (Interval & { kind: string; encounter_id: string })[]
}
export type Evidence = { source_id: string; end_ms: number; review_start_ms: number; review_end_ms: number }
export type Phone = { id: string; profile: Profile; events: Events; points: Point[]; evidence: Evidence[] }
export type Review = Evidence & { points: Point[]; index: number }
export type Truth = (Location & { phone_id: string })[]
export type Mode = 'traces' | 'density' | 'device' | 'forecast'
