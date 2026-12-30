import type { Domain } from '../nesting/window.ts'
import type { Grid } from './grid.ts'

/** A dry depression can lie below datum. Only a triangle backed by marine
 * samples can expose sea, and a cut channel cannot move the coastline. */
export const waterTypes = { dry: 0, sea: 1, lake: 2, river: 3 } as const

type Source =
  | Pick<Domain, 'mesh' | 'state' | 'flow' | 'channel'>
  | {
      xyz: ArrayLike<number> | null
      fields: {
        z: ArrayLike<number>
        solverZ: ArrayLike<number> | null
        ocean: Uint8Array
        lake: ArrayLike<number>
        depth: ArrayLike<number>
        riverDepth: ArrayLike<number> | null
      }
    }

/** Reusable scratch for a single pixel. Input heights are the actual exported
 * terrain (including diagnostic bathymetry), relative to the sea datum.
 * The routing spill level is deliberately not used as a lake elevation. */
export class SurfaceWater {
  private z: ArrayLike<number>
  private globe: boolean
  private ocean: Uint8Array
  private coverage: ArrayLike<number>
  private lake: ArrayLike<number>
  private river?: ArrayLike<number>
  marine = 0
  depth = 0

  constructor(p: Source) {
    if ('fields' in p) {
      const s = p.fields
      this.globe = !!p.xyz
      this.z = s.solverZ ?? s.z
      this.ocean = s.ocean
      this.coverage = s.lake
      this.lake = s.depth
      this.river = s.riverDepth ?? undefined
      return
    }
    this.z = p.state.z
    this.globe = 'xyz' in p.mesh
    this.ocean = p.flow.ocean
    this.coverage = p.flow.lakeFraction
    this.lake = p.flow.lakeDepth
    this.river = p.channel?.water
  }
  sample(i: number, j: number, k: number, a: number, b: number, c: number, terrain: number) {
    const z = this.z,
      sea = this.ocean,
      fraction = this.coverage
    this.marine = sea[i] * a + sea[j] * b + sea[k] * c
    if (
      this.marine > 0 &&
      terrain < 0 &&
      (this.globe || z[i] * a + z[j] * b + z[k] * c <= 0) &&
      2 * this.marine >= (z[i] <= 0 ? a : 0) + (z[j] <= 0 ? b : 0) + (z[k] <= 0 ? c : 0)
    ) {
      this.depth = -terrain
      return waterTypes.sea
    }
    const d = this.river
    const stream = d ? d[i] * a + d[j] * b + d[k] * c : 0
    // Section reconstruction already excludes deep lakes. A shallow pool in
    // the pre-cut terrain is superseded by a resolved channel here, even if
    // its old stage happens to be a few millimetres above the new surface.
    if (stream > 0.01) {
      this.depth = stream
      return waterTypes.river
    }
    this.depth = 0
    const u = fraction[i] * a,
      v = fraction[j] * b,
      w = fraction[k] * c
    if (u + v + w > 0.5) {
      // Use the stage of the dominant wet vertex. Blending water depth
      // with a dry mountainside would lift the lake toward the ridge.
      const site = u >= v && u >= w ? i : v >= w ? j : k
      const lake = z[site] + this.lake[site] - terrain
      if (lake > 0) {
        this.depth = lake
        return waterTypes.lake
      }
    }
    return waterTypes.dry
  }
}
export function waterRaster(p: Domain, grid: Grid, heights: Float32Array, mode: 'depth' | 'mask') {
  if (grid.mesh !== p.mesh || heights.length !== grid.face.length) throw Error('水体栅格与地形不匹配')
  const pixel = new SurfaceWater(p)
  const { face, u, v } = grid,
    t = p.mesh.triangles
  const result = mode === 'depth' ? new Float32Array(face.length) : new Uint8Array(face.length)
  for (let x = 0; x < face.length; x++) {
    const f = face[x],
      b = u[x],
      c = v[x]
    const category = pixel.sample(t[f], t[f + 1], t[f + 2], 1 - b - c, b, c, heights[x])
    result[x] = mode === 'depth' ? pixel.depth : category
  }
  return result
}
