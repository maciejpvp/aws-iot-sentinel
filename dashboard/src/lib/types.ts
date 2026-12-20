export type Coord = [number, number]
export type Location = { lon_deg: number; lat_deg: number }
export type Point = Location & { measured_ms: number; available_ms: number; accuracy_m: number }
export type PhoneRef = {
  phone_id: string
  profile: string
  events: string
  gps_days: { path: string; start_ms: number }[]
}
export type Manifest = {
  run_id: string
  release_id: string
  input_sha256?: string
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
export type Claim = { place_id: string; status: string; eligible_days: number; score: number }
export type Profile = {
  labels?: Record<string, { name: string; kind: string; confirmed: boolean }>
  home?: Claim
  work?: Claim
  places: (Location & { place_id: string; visits: number; visit_days: number; dwell_s: number })[]
  predictions: {
    decision_ms: number
    rank: number
    candidate_id: string
    share: number
    sample_count: number
  }[]
}
export type Interval = { start_ms: number; end_ms: number }
export type Stay = Interval & { place_id: string; clipped_start?: boolean; clipped_end?: boolean }
export type Events = {
  visits?: Stay[]
  recurring: { Origin: string; Destination: string; Days: number; Trips: number; First: number }[]
  trips: (Interval & { origin: string; destination: string; from_visit_id: string; distance_m: number })[]
  pairs: { phone_a: string; phone_b: string; together_s: number; moving_s: number; episodes: number }[]
  encounters: (Interval & { kind: string; encounter_id: string })[]
}
export type Evidence = { source_id: string; end_ms: number; review_start_ms: number; review_end_ms: number }
export type Device = {
  id: string
  owner: { id?: string; occupation?: string; firstName: string; lastName: string; age: number; nationality: string }
}
export type Phone = Device & { profile: Profile; events: Events; points: Point[]; evidence: Evidence[] }
export type Review = Evidence & { trajectory?: boolean; points: Point[]; index: number }
export type Truth = (Location & { phone_id: string })[]
