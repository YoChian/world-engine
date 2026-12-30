import Delaunator from 'delaunator'

/** Planar coordinates in metres. x east, y south. Each site owns a clipped Voronoi cell. */
export interface Mesh {
  n: number
  width: number
  height: number
  xy: Float64Array
  triangles: Uint32Array
  offsets: Uint32Array
  neighbors: Uint32Array
  lengths: Float64Array
  area: Float64Array
  boundary: Uint8Array
  /** Optional metric Voronoi face length and local components of directed unit edges. */
  dual?: Float64Array
  tangent?: Float32Array
}

export function prng(seed: number) {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function triangulate(
  xy: Float64Array,
  width: number,
  height: number,
  hypot: (x: number, y: number) => number = Math.hypot,
): Mesh {
  const n = xy.length / 2
  const { triangles, halfedges } = new Delaunator(xy)
  const offsets = new Uint32Array(n + 1)
  const next = (k: number) => (k % 3 === 2 ? k - 2 : k + 1)
  // Visit every undirected edge once, including the convex hull.
  for (let k = 0; k < triangles.length; k++)
    if (halfedges[k] < k) {
      offsets[triangles[k] + 1]++
      offsets[triangles[next(k)] + 1]++
    }
  for (let i = 1; i <= n; i++) offsets[i] += offsets[i - 1]
  const cursor = offsets.slice()
  const neighbors = new Uint32Array(offsets[n])
  const lengths = new Float64Array(offsets[n])
  for (let k = 0; k < triangles.length; k++)
    if (halfedges[k] < k) {
      const a = triangles[k],
        b = triangles[next(k)]
      const p = cursor[a]++,
        q = cursor[b]++
      neighbors[p] = b
      neighbors[q] = a
      lengths[p] = lengths[q] = hypot(xy[2 * a] - xy[2 * b], xy[2 * a + 1] - xy[2 * b + 1])
    }
  return {
    n,
    width,
    height,
    xy,
    triangles,
    offsets,
    neighbors,
    lengths,
    area: new Float64Array(n),
    boundary: new Uint8Array(n),
  }
}

// Clip the rectangle against bisectors using local coordinates to keep the area integral stable.
function cells(mesh: Mesh, centroids?: Float64Array) {
  const { width: w, height: h, xy, area, boundary, neighbors, offsets } = mesh
  let degree = 0
  for (let i = 0; i < mesh.n; i++) degree = Math.max(degree, offsets[i + 1] - offsets[i])
  let poly = new Float64Array(2 * (degree + 5)),
    scratch = poly.slice()
  for (let i = 0; i < mesh.n; i++) {
    const x = xy[2 * i],
      y = xy[2 * i + 1]
    poly.set([-x, -y, w - x, -y, w - x, h - y, -x, h - y])
    let count = 8
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e],
        dx = xy[2 * j] - x,
        dy = xy[2 * j + 1] - y
      const limit = (dx * dx + dy * dy) / 2
      let px = poly[count - 2],
        py = poly[count - 1],
        a = px * dx + py * dy - limit,
        out = 0
      for (let k = 0; k < count; k += 2) {
        const qx = poly[k],
          qy = poly[k + 1],
          b = qx * dx + qy * dy - limit
        if (a > 0 !== b > 0) {
          const t = a / (a - b)
          scratch[out++] = px + t * (qx - px)
          scratch[out++] = py + t * (qy - py)
        }
        if (b <= 0) {
          scratch[out++] = qx
          scratch[out++] = qy
        }
        px = qx
        py = qy
        a = b
      }
      const temp = poly
      poly = scratch
      scratch = temp
      count = out
    }
    let twice = 0,
      cx = 0,
      cy = 0
    for (let k = 0, p = count - 2; k < count; p = k, k += 2) {
      const a = poly[p] * poly[k + 1] - poly[k] * poly[p + 1]
      twice += a
      cx += (poly[p] + poly[k]) * a
      cy += (poly[p + 1] + poly[k + 1]) * a
      const u = x + poly[k],
        v = y + poly[k + 1]
      if (Math.min(u, v, w - u, h - v) < 1e-6) boundary[i] = 1
    }
    if (!(twice > 0)) throw Error('无效的 Voronoi 单元')
    area[i] = twice / 2
    if (centroids) {
      centroids[i * 2] = x + cx / (3 * twice)
      centroids[i * 2 + 1] = y + cy / (3 * twice)
    }
  }
}

export function makeMesh(seed: number, n = 24576, width = 120000, height = 90000): Mesh {
  if (!Number.isInteger(n) || n < 16 || !(width > 0 && height > 0)) throw Error('无效的网格参数')
  const random = prng(seed ^ 0x37a2af)
  let xy = new Float64Array(n * 2)
  for (let i = 0; i < n; i++) {
    xy[i * 2] = random() * width
    xy[i * 2 + 1] = random() * height
  }
  return relaxMesh(xy, width, height)
}

/** Build a metric graph from sites with variable density. Relaxation removes near-coincident pairs. */
export function relaxMesh(
  sites: Float64Array,
  width: number,
  height: number,
  passes = 2,
  hypot?: (x: number, y: number) => number,
): Mesh {
  let xy: Float64Array = sites
  const n = xy.length / 2
  if (!Number.isInteger(n) || n < 3 || !(width > 0 && height > 0)) throw Error('无效的采样点')
  for (let pass = 0; pass < passes; pass++) {
    const next = new Float64Array(2 * n)
    cells(triangulate(xy, width, height), next)
    xy = next
  }
  const mesh = triangulate(xy, width, height, hypot)
  cells(mesh)
  return mesh
}
