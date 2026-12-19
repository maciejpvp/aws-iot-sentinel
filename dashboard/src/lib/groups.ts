import type { Filter } from './release.ts'
export type ActivityField = 'category' | 'day_type' | 'day_period' | 'area' | 'weekday_name'
export type Segment = {
  Axis: 'age' | 'occupation' | 'nationality'
  Value: string
  Size: number
  Available?: Record<string, boolean>
}
export type ActivitySchema = {
  segments: Record<string, Segment>
  fields: Record<ActivityField, string[]>
  weeks: [number, number][]
}
export type Rule =
  | { field: 'movement' | 'region' | ActivityField; op: '=' | '<>'; value: string }
  | { field: 'local_hour' | 'iso_day'; op: '=' | '<>' | '>=' | '<='; value: number }
export type Block = { op: 'AND' | 'OR'; children: (Rule | Block)[] }
export type Group = { id: string; name: string; root: Block; segment?: string }
export const activityFields = {
  category: 'Kategoria miejsca',
  day_type: 'Typ dnia',
  day_period: 'Pora dnia',
  area: 'Rejon postoju',
  weekday_name: 'Dzień tygodnia',
}
export const fields = {
  ...activityFields,
  movement: 'Ruch netto',
  region: 'Rejon',
  local_hour: 'Godzina',
  iso_day: 'Dzień tygodnia',
}
export const operators = (field: Rule['field']) =>
  field !== 'local_hour' && field !== 'iso_day' ? ['=', '<>'] : ['=', '<>', '>=', '<=']
export const all: Block = { op: 'AND', children: [{ field: 'local_hour', op: '>=', value: 0 }] }
export const moving: Block = {
  op: 'OR',
  children: [
    { field: 'movement', op: '=', value: 'long' },
    { field: 'movement', op: '=', value: 'local' },
  ],
}

export function validTree(root: Block, regions: string[], movements: string[], schema?: ActivitySchema) {
  let budget = 64
  function valid(node: Rule | Block, depth: number): boolean {
    if (!node || typeof node !== 'object' || --budget < 0 || depth > 5) return false
    if ('children' in node)
      return (
        depth < 5 &&
        ['AND', 'OR'].includes(node.op) &&
        Array.isArray(node.children) &&
        node.children.length > 0 &&
        node.children.every((c) => valid(c, depth + 1))
      )
    if (!Object.hasOwn(fields, node.field) || !operators(node.field).includes(node.op)) return false
    if (schema)
      return (
        Object.hasOwn(activityFields, node.field) &&
        schema.fields[node.field as ActivityField].includes(String(node.value)) &&
        typeof node.value === 'string' &&
        (node.value !== 'Wszystkie' || node.op === '=')
      )
    if (Object.hasOwn(activityFields, node.field)) return false
    if (node.field === 'movement') return movements.includes(node.value)
    if (node.field === 'region') return regions.includes(node.value)
    return (
      typeof node.value === 'number' &&
      Number.isInteger(node.value) &&
      (node.field === 'iso_day' ? node.value >= 1 && node.value <= 7 : node.value >= 0 && node.value <= 23)
    )
  }
  return valid(root, 0) && 'children' in root
}

export function saveGroup(groups: Group[], draft: Group) {
  const name = draft.name.trim()
  if (
    !name ||
    name.length > 60 ||
    groups.some((g) => g.id !== draft.id && g.name.toLowerCase() === name.toLowerCase())
  )
    return null
  const group = { ...draft, name }
  return groups.some((g) => g.id === draft.id)
    ? groups.map((g) => (g.id === draft.id ? group : g))
    : [...groups, group]
}

export function fromFilter(f: Filter): Block | undefined {
  if (f.device || f.cells || f.place || f.origin || (f.cohort && f.cohort !== 'moving')) return
  const children: Block['children'] = []
  if (f.movement) children.push({ field: 'movement', op: '=', value: f.movement })
  if (f.region) children.push({ field: 'region', op: '=', value: f.region })
  if (f.cohort) children.push(moving)
  if (children.length) return { op: 'AND', children }
}

export function compatible(a: Group, b: Group, schema?: ActivitySchema) {
  if (a.id === b.id) return false
  if (!a.segment || !b.segment) return !a.segment && !b.segment
  return !!schema?.segments[a.segment] && schema.segments[a.segment].Axis === schema.segments[b.segment]?.Axis
}
export const publicPlaces: Block = {
  op: 'AND',
  children: [{ field: 'category', op: '=', value: 'Wszystkie' }],
}
export const occupations: Record<string, string> = {
  office: 'Praca biurowa',
  remote: 'Praca zdalna',
  shift: 'Praca zmianowa',
  student: 'Studia',
  retired: 'Emerytura',
  tourist: 'Turystyka',
  unemployed: 'Bez zatrudnienia',
}
