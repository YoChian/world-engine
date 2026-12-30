import type { Files } from './files.ts'
import { gates } from '../nesting/transfer.ts'
import { statistics } from '../planet/world.ts'
import { connections } from '../nesting/inspect.ts'
import meta from '../../package.json' with { type: 'json' }

export const version = meta.version
export interface Entry {
  name: string
  bytes: number
  sha256: string
}
export function manifest(files: Files, entries: Entry[]) {
  const { model: p, recipe, options } = files
  const a = 'boundary' in p ? connections(p) : null
  return {
    engine: 'world-engine',
    version,
    recipe,
    options,
    level: p.level,
    nodes: p.mesh.n,
    spacing_m: p.spacing,
    projection: p.projection?.spec ?? 'lon-lat',
    river_cutoff_m3_s: gates[p.level] * options.density,
    statistics: statistics(p),
    connections: a
      ? {
          warnings: a.warnings,
          trunks: a.trunks,
          routed: a.routed,
          connected: a.connected,
          entries: a.entries,
          arrived: a.arrived,
          traced_m3_s: a.traced,
          arrived_m3_s: a.linked,
          mouths: a.estuaries.outlets,
          isolated: a.estuaries.isolated,
          protected_nodes: a.inlets.protected,
          lowered_nodes: a.inlets.lowered,
          max_cut_m: a.inlets.maxCut,
          max_rim_error_m: a.margin,
          relative_rain_error: a.rainError,
        }
      : null,
    files: entries,
  }
}
