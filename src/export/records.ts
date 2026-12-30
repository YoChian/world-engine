import { type Recipe } from '../atlas/recipe.ts'
import type { Model } from '../atlas/session.ts'
import { YEAR } from '../engine/fields.ts'
import { biomes } from '../planet/climate.ts'
import { statistics } from '../planet/world.ts'

/** Row indices are stable only within this mesh. Preserve the physical fields,
 * all split-flow fractions and boundary conditions with no display resampling. */
export function records(model: Model, r: Recipe) {
  const { mesh: m, state: s, flow: f, climate: w } = model
  const world = 'tectonics' in model
  const graph = {
    offsets: m.offsets,
    neighbors: m.neighbors,
    length_m: m.lengths,
    fraction: f.weights,
    primaryEdge: f.primaryEdge,
    receiver: f.receiver,
    outletFirst: f.order,
    channelTo: s.channelTo,
    channelLow_m: s.channelLow,
    guided: f.guided,
  }
  const data = {
    format: 'world-engine/mesh',
    version: 1,
    recipe: r,
    domain: {
      level: model.level,
      step: s.step,
      dt_yr: model.dt,
      n: m.n,
      spacing_m: model.spacing,
      projection: world ? { radius: model.mesh.radius } : model.projection.spec,
      indexBase: 0,
      biomes,
    },
    geometry: {
      triangles: m.triangles,
      area_m2: m.area,
      open: m.boundary,
      ...(world ? { unit_xyz: model.mesh.xyz } : { east_south_m: m.xy }),
    },
    graph,
    fields: {
      height_m: s.z,
      ...(!world
        ? {
            terrain_m: model.channel.bed,
            river_depth_m: model.channel.water,
            river_flow_m3_s: model.channel.flux,
          }
        : {}),
      bed_m: s.bed,
      sediment_m: s.sediment,
      eroded_m: s.eroded,
      uplifted_m: s.uplifted,
      forcing_mm_yr: s.forcing,
      lithology: s.lithology,
      resistance: s.resistance,
      rain_mm_yr: s.rainfall,
      runoff_m_yr: s.runoff,
      temp_C: w.temp,
      windE_m_s: w.windE,
      windN_m_s: w.windN,
      pet_mm_yr: w.pet,
      evap_mm_yr: w.evap,
      biome: w.biome,
      sea: f.ocean,
      spill_m: f.level,
      lakeFraction: f.lakeFraction,
      lakeDepth_m: f.lakeDepth,
      discharge_m3_s: f.discharge.map((q) => q / YEAR),
      absorbed_m3_yr: f.absorbed,
    },
    ...(world
      ? {
          plates: model.tectonics.atlas.ps,
          crust: model.tectonics.crust,
          contacts: model.tectonics.edges,
        }
      : {
          inflow_m3_yr: model.waterInput,
          sedimentInput_m3_yr: model.sedimentInput,
          boundary: model.audit(),
          channel: { estimated_area_m2: model.channel.area, diagnostic_cut_m3: model.channel.volume },
        }),
    statistics: statistics(model),
  }
  return JSON.stringify(data, (_, v) =>
    ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : v,
  )
}
