import type { Analysis, Cluster } from './release'
import type { Tracks } from './playback'
import type { Device } from './types'

export const layers = { regions: 'Rejony', clusters: 'Skupiska', cells: 'Pola', gps: 'GPS' }
export type Layer = keyof typeof layers

export function allowedLayer(layer: Layer, restricted: boolean, simulation: boolean): Layer {
  if (restricted || (layer === 'gps' && !simulation) || (layer === 'cells' && simulation)) return 'regions'
  return layer
}

export function needsGps(
  simulation: boolean,
  restricted: boolean,
  layer: Layer,
  mapVisible: boolean,
  deviceDetail: boolean,
  regionDetail = false,
) {
  return (
    simulation &&
    !restricted &&
    (deviceDetail || (mapVisible && (layer === 'gps' || (layer === 'regions' && regionDetail))))
  )
}

export const detailZoom = 3

// The API appends one fix from the following hour for playback interpolation.
export function regionPhones(
  cells: Cluster[],
  tracks: Tracks,
  devices: Map<string, Device>,
  from: number,
  until: number,
) {
  return cells.flatMap((cell) =>
    (cell.Members ?? []).flatMap((id) => {
      const device = devices.get(id)
      const fix = tracks[id]?.findLast(([t]) => t >= from && t < until)
      if (!device || !fix) return []
      return [{ device, area: cell.Area, at: fix[0], x: fix[1] / 10, y: fix[2] / 10 }]
    }),
  )
}

export type RegionPhone = ReturnType<typeof regionPhones>[number]

// Keep a separate click target for phones sharing a fix. The connector ends at the original fix.
export function markerPosition(
  x: number,
  y: number,
  placed: { x: number; y: number }[],
  width: number,
  height: number,
) {
  const free = (a: number, b: number) => placed.every((p) => (a - p.x) ** 2 + (b - p.y) ** 2 >= 121)
  if (free(x, y)) return { x, y }
  for (let ring = 1; ring <= 4; ring++) {
    for (let i = 0; i < 6 * ring; i++) {
      const angle = (Math.PI * i) / (3 * ring)
      const a = x + 12 * ring * Math.cos(angle),
        b = y + 12 * ring * Math.sin(angle)
      if (a >= 6 && b >= 6 && a < width - 6 && b < height - 6 && free(a, b)) return { x: a, y: b }
    }
  }
  return { x, y }
}

type SpatialData = {
  Regions: Analysis['Regions']
  Distribution: Pick<Analysis['Distribution'][number], 'Areas' | 'Clusters' | 'Cells'>[]
}
export function spatialRows(data: SpatialData, slot: number, restricted: boolean, layer: Layer) {
  const dist = data.Distribution[slot]
  if (layer === 'regions') {
    return Object.entries(restricted ? data.Regions : dist.Areas)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count, id: name, cluster: undefined }))
  }
  if (layer === 'gps') return []
  const clusters = layer === 'clusters' ? dist.Clusters : dist.Cells.toSorted((a, b) => b.Total - a.Total)
  return clusters.map((cluster: Cluster, i) => ({
    name: layer === 'clusters' ? 'Skupisko ' + (i + 1) : 'Pole ' + cluster.Cells[0],
    count: cluster.Total,
    id: slot + '/' + cluster.Cells.join(),
    cluster,
  }))
}
export type SpatialRow = ReturnType<typeof spatialRows>[number]
