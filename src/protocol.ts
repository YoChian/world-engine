import type { Params } from './engine/fields.ts'
import type { Model } from './engine/model.ts'
import type { Layer } from './view/layers.ts'

export type Request =
  | { kind: 'start'; params: Params; step: number; layer: Layer }
  | { kind: 'seek'; step: number; layer: Layer }
  | { kind: 'export' }
export interface Frame {
  kind: 'frame'
  step: number
  layer: Layer
  width: number
  height: number
  pixels: Uint8ClampedArray<ArrayBuffer>
  geometry?: {
    xy: Float64Array
    triangles: Uint32Array
    offsets: Uint32Array
    neighbors: Uint32Array
    w: number
    h: number
  }
  budget: ReturnType<Model['budget']>
  z: Float64Array
  eroded: Float64Array
  sediment: Float64Array
  rainfall: Float64Array
  resistance: Float64Array
  discharge: Float64Array
  receiver: Int32Array
  weights: Float64Array
  aggradation?: Float64Array
  level: Float64Array
  ocean: Uint8Array
}
export type Reply =
  | Frame
  | { kind: 'file'; json: string }
  | { kind: 'progress'; step: number; target: number }
  | { kind: 'error'; message: string }
