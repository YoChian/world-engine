import type { Mesh } from './mesh.ts'

export function flowState(n: number) {
  return {
    receiver: new Int32Array(n),
    length: new Float64Array(n),
    order: new Int32Array(n),
    level: new Float64Array(n),
    discharge: new Float64Array(n),
    ocean: new Uint8Array(n),
    heap: new Int32Array(n),
    visited: new Uint8Array(n),
    input: 0,
    output: 0,
  }
}
export type Flow = ReturnType<typeof flowState>

/** Priority flood from the open perimeter. The spill surface is virtual: the bed is never filled here.
 * order is downstream-first. On a flat, an earlier flood parent is always a valid receiver.
 */
export function route(m: Mesh, z: Float64Array, runoff: Float64Array, f: Flow) {
  const { n, boundary, area, offsets, neighbors, lengths } = m
  const { heap, receiver, length, order, level, discharge, ocean, visited } = f
  let size = 0
  const push = (i: number) => {
    let k = size++
    while (k > 0) {
      const p = (k - 1) >> 1
      if (level[heap[p]] <= level[i]) break
      heap[k] = heap[p]
      k = p
    }
    heap[k] = i
  }
  const pop = () => {
    const top = heap[0],
      last = heap[--size]
    let k = 0
    while (k * 2 + 1 < size) {
      let child = k * 2 + 1
      if (child + 1 < size && level[heap[child + 1]] < level[heap[child]]) child++
      if (level[last] <= level[heap[child]]) break
      heap[k] = heap[child]
      k = child
    }
    heap[k] = last
    return top
  }
  visited.fill(0)
  receiver.fill(-1)
  length.fill(0)
  for (let i = 0; i < n; i++)
    if (boundary[i]) {
      visited[i] = 1
      level[i] = Math.max(0, z[i])
      push(i)
    }
  let count = 0
  while (size) {
    const i = pop()
    order[count++] = i
    for (let k = offsets[i]; k < offsets[i + 1]; k++) {
      const j = neighbors[k]
      if (visited[j]) continue
      visited[j] = 1
      receiver[j] = i
      length[j] = lengths[k]
      level[j] = Math.max(z[j], level[i])
      push(j)
    }
  }
  if (count !== n) throw Error('网格与开边界不连通')
  f.input = 0
  for (let i = 0; i < n; i++) {
    // Only below-datum sites connected to open sea are marine.
    ocean[i] = Number(level[i] <= 0)
    if (ocean[i] || boundary[i]) {
      receiver[i] = -1
      length[i] = 0
      discharge[i] = 0
      continue
    }
    discharge[i] = runoff[i] * area[i]
    f.input += discharge[i]
    let best = 0
    for (let k = offsets[i]; k < offsets[i + 1]; k++) {
      const j = neighbors[k]
      const slope = (level[i] - level[j]) / lengths[k]
      if (slope > best) {
        best = slope
        receiver[i] = j
        length[i] = lengths[k]
      }
    }
  }
  f.output = 0
  for (let p = n - 1; p >= 0; p--) {
    const i = order[p],
      j = receiver[i]
    if (j >= 0) discharge[j] += discharge[i]
    else f.output += discharge[i]
  }
}
