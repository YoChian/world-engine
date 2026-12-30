/** Reusable entry point without a worker, a canvas or a browser. */
import { Atlas, type Progress } from './atlas/session.ts'
import { type Recipe, recipe } from './atlas/recipe.ts'

export { Atlas, type Model, type Progress } from './atlas/session.ts'
export {
  type Recipe,
  type Visit,
  recipe,
  openRecipe,
  decode,
  enter,
  back,
  seek,
  currentStep,
  filename,
} from './atlas/recipe.ts'
export {
  type WorldConfig,
  worldDefaults,
  levels,
  LIMITS,
  LAST_STEP,
  WORLD_DT,
} from './planet/settings.ts'
export { Planet, statistics, checkBalance } from './planet/world.ts'
export { type Place, EARTH, direction, place, windowProjection } from './planet/geo.ts'
export { Patch, SPINUP, MAX_LOCAL_STEP } from './nesting/patch.ts'
export { type Domain, plan, nodePosition, scaleNames, widths } from './nesting/window.ts'
export { riverSite, bankSite, transit, connections } from './nesting/inspect.ts'
export { mouth } from './analysis/coast.ts'
export { estuaries } from './analysis/estuary.ts'
export { upstream, drainage, profile } from './analysis/drainage.ts'
export { riverCollection, rivers, section } from './cartography/rivers.ts'
export { Grid } from './cartography/grid.ts'
export { waterTypes, waterRaster } from './cartography/water.ts'
export { layers, type Layer } from './cartography/colors.ts'
export { Files, assets, type Asset, type Output, type Options } from './export/files.ts'
export { terrainArchive, type ArchiveProgress } from './export/archive.ts'
export { version } from './export/manifest.ts'
export { compareDates, riverHistory, type Series } from './atlas/epochs.ts'

/** One-shot replay. Keep an Atlas instead to reuse ancestor states. */
export function simulate(r: Recipe = recipe(), onProgress?: (p: Progress) => void) {
  const atlas = new Atlas()
  for (const value of atlas.select(r)) onProgress?.(value)
  return atlas.model
}
