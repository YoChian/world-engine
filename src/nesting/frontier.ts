/** Deterministic decrease-key min heap for repeated local graph searches. */
export class Frontier {
  size = 0
  ids: Int32Array
  positions: Int32Array
  keys: Float64Array
  constructor(n: number) {
    this.ids = new Int32Array(n)
    this.positions = new Int32Array(n).fill(-1)
    this.keys = new Float64Array(n)
  }
  clear() {
    for (let k = 0; k < this.size; k++) this.positions[this.ids[k]] = -1
    this.size = 0
  }
  push(id: number, value: number) {
    const { ids, positions, keys } = this
    let k = positions[id]
    if (k < 0) k = this.size++
    else if (value >= keys[id]) return
    keys[id] = value
    while (k > 0) {
      const j = (k - 1) >> 1,
        parent = ids[j]
      if (keys[parent] <= value) break
      ids[k] = parent
      positions[parent] = k
      k = j
    }
    ids[k] = id
    positions[id] = k
  }
  pop() {
    const { ids, positions, keys } = this
    const id = ids[0],
      back = ids[--this.size]
    positions[id] = -1
    if (this.size) {
      let k = 0
      while (2 * k + 1 < this.size) {
        let c = 2 * k + 1
        if (c + 1 < this.size && keys[ids[c + 1]] < keys[ids[c]]) c++
        if (keys[back] <= keys[ids[c]]) break
        ids[k] = ids[c]
        positions[ids[k]] = k
        k = c
      }
      ids[k] = back
      positions[back] = k
    }
    return id
  }
}
