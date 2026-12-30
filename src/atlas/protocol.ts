import type { Layer } from '../cartography/colors.ts'
import type { Recipe } from './recipe.ts'
import type { Frame, MapImage } from './frame.ts'
import type { Progress } from './session.ts'
import type { Trace } from './tracing.ts'
import type { Asset } from '../export/files.ts'
import type { Series } from './epochs.ts'

export type FileFormat = 'map' | 'archive' | Asset
export type Settings = { recipe: Recipe; layer: Layer; relief: boolean; density: number; gauge?: number }
export type Job = { id: number } & Settings &
  (
    | { kind: 'render'; preview: boolean }
    | { kind: 'trace'; gauge: number; width: number }
    | { kind: 'history'; referenceStep: number }
    | { kind: 'export'; format: FileFormat; width: number }
  )
export type Result = { id: number } & (
  | { kind: 'progress'; progress: Progress }
  | { kind: 'drawing' }
  | { kind: 'packing'; index: number; total: number }
  | { kind: 'scanning'; index: number; total: number }
  | { kind: 'history'; series: Series }
  | { kind: 'ready'; frame: Frame }
  | { kind: 'trace'; trace: Trace }
  | { kind: 'image'; map: MapImage; mask?: Uint8ClampedArray }
  | { kind: 'file'; file: Blob; suffix: string }
  | { kind: 'error'; message: string }
)
