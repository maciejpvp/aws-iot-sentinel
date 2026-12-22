export type Week = { Start: string; From: number; Until: number }
export type Community = {
  group_id: string
  members: string[]
  edge_ids: number[]
  predecessors: string[] | null
}
export type Catalog = Week & {
  Groups: Community[]
  Uncertain: string[] | null
  Connections: Record<
    string,
    {
      A: string
      B: string
      Days: number
      Minutes: number
      Observed: number
      Moving: number
      Stationary: number
      Excluded: number
      Episodes: string[]
    }
  >
  Proof: Record<string, { phone_a: string; phone_b: string; start_ms: number; end_ms: number; kind: string }>
  History: { Start: string; Groups: Community[]; Uncertain: string[] | null }[]
}
export function selectedWeek(weeks: Week[], until: number, pinned: string | null) {
  return pinned ? weeks.find((w) => w.Start === pinned) : weeks.findLast((w) => w.Until <= until)
}
export function overlap(a: string[], b: string[], minimum: number) {
  const shared = a.filter((id) => b.includes(id)).length
  const hidden = [a.length, b.length, shared, a.length - shared, b.length - shared].some(
    (n) => n > 0 && n < minimum,
  )
  return hidden ? undefined : shared
}
