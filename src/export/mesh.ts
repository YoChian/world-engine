import { type Domain } from '../nesting/window.ts'
import type { Sphere } from '../planet/sphere.ts'
import { EARTH } from '../planet/geo.ts'
import { join } from './elevation.ts'

/** Binary glTF 2.0, actual terrain vertices and oriented triangles. Metres, Y up.
 * A global mesh carries the actual sea floor. No filled ocean shell is exported. */
export function terrainGLB(p: Domain, colors: Uint8Array, vertical = 1) {
  const m = p.mesh,
    z = p.channel?.bed ?? p.state.z,
    n = m.n,
    t = m.triangles
  if (colors.length !== 4 * n || !(vertical > 0 && Number.isFinite(vertical)))
    throw Error('无效的三维导出设置')
  const points = new Float32Array(n * 3),
    normals = new Float32Array(n * 3)
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < n; i++) {
    const height = z[i] * vertical
    const k = 3 * i
    if (p.projection) {
      points[k] = m.xy[2 * i] - m.width / 2
      points[k + 1] = height
      points[k + 2] = m.xy[2 * i + 1] - m.height / 2
    } else {
      const sphere = m as Sphere,
        r = sphere.radius + height
      points[k] = sphere.xyz[k] * r
      points[k + 1] = sphere.xyz[k + 2] * r
      points[k + 2] = -sphere.xyz[k + 1] * r
    }
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], points[k + a])
      hi[a] = Math.max(hi[a], points[k + a])
    }
  }
  const faces = t.slice()
  for (let k = 0; k < t.length; k += 3) {
    const i = t[k] * 3,
      j = t[k + 1] * 3,
      l = t[k + 2] * 3
    const ax = points[j] - points[i],
      ay = points[j + 1] - points[i + 1],
      az = points[j + 2] - points[i + 2]
    const bx = points[l] - points[i],
      by = points[l + 1] - points[i + 1],
      bz = points[l + 2] - points[i + 2]
    let x = ay * bz - az * by,
      y = az * bx - ax * bz,
      z = ax * by - ay * bx
    if ((p.projection ? y : x * points[i] + y * points[i + 1] + z * points[i + 2]) < 0) {
      faces[k + 1] = t[k + 2]
      faces[k + 2] = t[k + 1]
      x = -x
      y = -y
      z = -z
    }
    for (const id of [i, j, l]) {
      normals[id] += x
      normals[id + 1] += y
      normals[id + 2] += z
    }
  }
  for (let k = 0; k < normals.length; k += 3) {
    const l = Math.hypot(normals[k], normals[k + 1], normals[k + 2])
    if (l === 0) normals[k + 1] = 1
    else for (let j = 0; j < 3; j++) normals[k + j] /= l
  }
  const binary = join([
    new Uint8Array(points.buffer),
    new Uint8Array(normals.buffer),
    colors,
    new Uint8Array(faces.buffer),
  ])
  const desc = {
    asset: { version: '2.0', generator: 'World Engine' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Terrain', mesh: 0 }],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }] },
    ],
    materials: [
      {
        name: 'Surface',
        pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.91 },
        doubleSided: true,
      },
    ],
    buffers: [{ byteLength: binary.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: points.byteLength, target: 34962 },
      { buffer: 0, byteOffset: points.byteLength, byteLength: normals.byteLength, target: 34962 },
      { buffer: 0, byteOffset: 24 * n, byteLength: colors.byteLength, target: 34962 },
      { buffer: 0, byteOffset: 28 * n, byteLength: faces.byteLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min: lo, max: hi },
      { bufferView: 1, componentType: 5126, count: n, type: 'VEC3' },
      { bufferView: 2, componentType: 5121, count: n, type: 'VEC4', normalized: true },
      { bufferView: 3, componentType: 5125, count: t.length, type: 'SCALAR' },
    ],
    extras: {
      seed: p.config.seed,
      level: p.level ?? 0,
      vertical,
      projection: p.projection?.spec ?? { radius: EARTH },
      step: p.state.step,
    },
  }
  const text = new TextEncoder().encode(JSON.stringify(desc))
  const padded = Math.ceil(text.length / 4) * 4
  const head = new Uint8Array(28 + padded),
    data = new DataView(head.buffer)
  data.setUint32(0, 0x46546c67, true)
  data.setUint32(4, 2, true)
  data.setUint32(8, head.length + binary.length, true)
  data.setUint32(12, padded, true)
  data.setUint32(16, 0x4e4f534a, true)
  head.fill(32, 20, 20 + padded)
  head.set(text, 20)
  data.setUint32(20 + padded, binary.length, true)
  data.setUint32(24 + padded, 0x004e4942, true)
  return join([head, binary])
}
