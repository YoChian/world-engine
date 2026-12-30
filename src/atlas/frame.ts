import { type Model } from './session.ts'
import type { Recipe } from './recipe.ts'
import type { Layer } from '../cartography/colors.ts'
import type { Texture } from '../cartography/texture.ts'
import { rivers, segmentEnds } from '../cartography/rivers.ts'
import { gates } from '../nesting/transfer.ts'
import { transit, riverSite, bankSite } from '../nesting/inspect.ts'
import { mouth } from '../analysis/coast.ts'
import { riverEpoch } from '../analysis/difference.ts'
import { nodePosition } from '../nesting/window.ts'
import { type MarginType } from '../planet/margins.ts'
import { type Vec, basis, cross, dot, minus, place, unit, vec } from '../planet/geo.ts'
import { statistics, type Planet } from '../planet/world.ts'
import { YEAR } from '../engine/fields.ts'
import { velocity } from '../planet/plates.ts'
import type { Trace } from './tracing.ts'

export type MapImage = ReturnType<Texture['draw']>
export type Frame = ReturnType<typeof frame>

function uv(q: Vec) {
  const { lat, lon } = place(q)
  return [0.5 + lon / 360, 0.5 - lat / 180]
}
function borders(p: Planet) {
  const { mesh: m, tectonics: c } = p,
    t = m.triangles
  const sides = new Map<MarginType, number[]>()
  const center = (i: number, j: number) => {
    let e = m.offsets[i]
    while (m.neighbors[e] !== j && e < m.offsets[i + 1]) e++
    if (e === m.offsets[i + 1]) throw Error('板块边界不在球面邻接图上')
    const k = 3 * m.left[e],
      a = vec(m.xyz, t[k]),
      b = vec(m.xyz, t[k + 1]),
      d = vec(m.xyz, t[k + 2])
    return uv(unit(cross(minus(b, a), minus(d, a))))
  }
  for (const edge of c.edges) {
    const { i, j, kind } = edge
    if (!sides.has(kind)) sides.set(kind, [])
    sides.get(kind)!.push(...center(i, j), ...center(j, i))
  }
  const lines = [...sides].map(([kind, points]) => ({ kind, points: Float32Array.from(points) }))
  const motion = new Float32Array(m.n * 2)
  for (let i = 0; i < m.n; i++) {
    const v = vec(m.xyz, i),
      a = velocity(c.atlas.ps[c.crust.owner[i]], v)
    const { east, north } = basis(place(v))
    motion[2 * i] = dot(a, east)
    motion[2 * i + 1] = dot(a, north)
  }
  return {
    lines,
    motion,
    plate: c.crust.owner.slice(),
    age: Float32Array.from(c.crust.age),
    continental: Float32Array.from(c.crust.continental),
  }
}
function channels(p: Model, gate: number) {
  const list = rivers(p, gate)
  const points = new Float32Array(4 * list.length),
    source = new Int32Array(list.length),
    q = new Float32Array(list.length),
    flags = new Uint8Array(list.length)
  const { width, height, xy } = p.mesh
  for (let a = 0; a < list.length; a++) {
    const item = list[a],
      { i, j, t, primary } = item
    source[a] = i
    q[a] = item.q
    flags[a] =
      (primary ? 1 : 0) |
      (p.flow.lakeFraction[i] > 0.5 ? 2 : 0) |
      (p.flow.guided[i] && primary ? 4 : 0) |
      (item.linked ? 8 : 0)
    if (!p.level) {
      const [x, y] = segmentEnds(p, item)
      points.set(uv(x), 4 * a)
      points.set(uv(y), 4 * a + 2)
    } else {
      const x = xy[2 * i],
        y = xy[2 * i + 1]
      points[4 * a] = x / width
      points[4 * a + 1] = y / height
      points[4 * a + 2] = (x + (xy[2 * j] - x) * t) / width
      points[4 * a + 3] = (y + (xy[2 * j + 1] - y) * t) / height
    }
  }
  return { points, q, flags, gate, source }
}
export function frame(
  model: Model,
  recipe: Recipe,
  map: MapImage,
  layer: Layer,
  density: number,
  relief: boolean,
  trace: Trace | null = null,
) {
  const { mesh: m, flow: f, state: s, climate: c, level } = model
  const summary = statistics(model)
  const epoch = riverEpoch(model)
  const channel = 'channel' in model ? model.channel : null
  const z = channel?.bed ?? s.z
  let peak = 0,
    low = Infinity
  const uv = new Float32Array(m.n * 2),
    wind = new Float32Array(m.n * 2)
  const site = (i: number) => place(nodePosition(model, i))
  let change = -1,
    front = -1
  for (let i = 0; i < m.n; i++) {
    uv[2 * i] = m.xy[2 * i] / m.width
    if (z[i] > z[peak]) peak = i
    if (z[i] < low) low = z[i]
    uv[2 * i + 1] = m.xy[2 * i + 1] / m.height
    if (model.projection) {
      const { east, north } = basis(site(i))
      const horizontal = model.projection.east,
        vertical = model.projection.north
      wind[2 * i] = dot(horizontal, east) * c.windE[i] + dot(horizontal, north) * c.windN[i]
      wind[2 * i + 1] = dot(vertical, east) * c.windE[i] + dot(vertical, north) * c.windN[i]
    } else {
      wind[2 * i] = c.windE[i]
      wind[2 * i + 1] = c.windN[i]
    }
    if (s.forcing[i] > change && s.z[i] > 0) {
      change = s.forcing[i]
      front = i
    }
  }
  const river = riverSite(model)
  let coverage = null
  if ('boundary' in model) {
    const audit = model.audit(),
      check = transit(model)
    coverage = {
      ...audit,
      connected: check.connected,
      arrived: check.traces.filter((t) => t.arrived).length,
      entries: check.traces.length,
      linked: check.linked,
      traced: check.water,
    }
  }
  return {
    recipe,
    map,
    trace,
    layer,
    relief,
    level,
    summary,
    coverage,
    terrain: { area: channel?.area ?? 0, volume: channel?.volume ?? 0, min: low, max: z[peak] },
    density,
    dt: model.dt,
    spacing: model.spacing,
    extent: model.projection?.spec,
    positions: uv,
    xyz: 'xyz' in m ? Float64Array.from(m.xyz as Float64Array) : null,
    triangles: m.triangles.slice(),
    wind,
    tectonics: 'tectonics' in model ? borders(model) : null,
    rivers: channels(model, gates[level] * density),
    epoch,
    sites: {
      peak: site(peak),
      river,
      bank: bankSite(model),
      coast: mouth(model),
      uplift: front < 0 || change <= 0 ? null : site(front),
    },
    fields: {
      z: Float32Array.from(z),
      solverZ: channel ? Float32Array.from(s.z) : null,
      riverDepth: channel ? Float32Array.from(channel.water) : null,
      riverFlow: channel ? Float32Array.from(channel.flux) : null,
      rain: Float32Array.from(s.rainfall),
      runoff: Float32Array.from(s.runoff, (x) => x * 1000),
      temperature: Float32Array.from(c.temp),
      biome: c.biome.slice(),
      q: Float32Array.from(f.discharge, (x) => x / YEAR),
      sediment: Float32Array.from(s.sediment),
      eroded: Float32Array.from(s.eroded),
      rock: Float32Array.from(s.lithology),
      uplift: Float32Array.from(s.forcing),
      ocean: epoch.ocean,
      lake: Float32Array.from(f.lakeFraction),
      depth: Float32Array.from(f.lakeDepth),
      receiver: epoch.receiver,
      share: Float32Array.from(f.primaryEdge, (e) => (e < 0 ? 0 : f.weights[e])),
      inherited: f.guided.slice(),
      evap: Float32Array.from(c.evap),
    },
  }
}
