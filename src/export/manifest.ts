import type { Files } from './files.ts'
import { gates } from '../nesting/transfer.ts'
import { statistics } from '../planet/world.ts'
import meta from '../../package.json' with { type: 'json' }

export const version = meta.version
export interface Entry {
  name: string
  bytes: number
  sha256: string
}
export function manifest(files: Files, entries: Entry[]) {
  const { model: p, recipe, options } = files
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
    files: entries,
  }
}
