import type { Layer } from '../cartography/colors.ts'
import type { Recipe } from './recipe.ts'
import type { Frame, MapImage } from './frame.ts'
import type { Progress } from './session.ts'

export type FileFormat = 'map' | 'png16' | 'tiff' | 'glb' | 'rivers' | 'fields'
export type Settings = { recipe: Recipe; layer: Layer; relief: boolean; density: number }
export type Job = { id: number } & Settings &
  ({ kind: 'render'; preview: boolean } | { kind: 'export'; format: FileFormat; width: number })
export type Result = { id: number } & (
  | { kind: 'progress'; progress: Progress }
  | { kind: 'drawing' }
  | { kind: 'ready'; frame: Frame }
  | { kind: 'image'; map: MapImage }
  | { kind: 'file'; file: Blob; suffix: string }
  | { kind: 'error'; message: string }
)
