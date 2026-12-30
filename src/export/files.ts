import { Grid } from '../cartography/grid.ts'
import { Texture } from '../cartography/texture.ts'
import { type Layer, layers, globalOnly, vertexColors } from '../cartography/colors.ts'
import { riverCollection } from '../cartography/rivers.ts'
import { gates } from '../nesting/transfer.ts'
import { type Recipe, currentStep, decode } from '../atlas/recipe.ts'
import { type Model } from '../atlas/session.ts'
import { records } from './records.ts'
import { terrainGLB } from './mesh.ts'
import { pngHeight, pngTexture, geotiff } from './elevation.ts'

export const assets = ['texture', 'tiff', 'png16', 'glb', 'rivers', 'fields'] as const
export type Asset = (typeof assets)[number]
export type Output = { contents: Uint8Array | string; type: string; suffix: string }
export interface Options {
  layer?: Layer
  width?: number
  density?: number
  relief?: boolean
}
export function validateOptions(
  { layer = 'natural', width = 2048, density = 1 }: Options,
  level: number,
) {
  if (!Object.hasOwn(layers, layer) || (level && globalOnly(layer))) throw Error('当前层级不支持这个图层')
  if (![0.25, 1, 4, 12].includes(density)) throw Error('河网密度参数无效')
  if (!Number.isInteger(width) || width < 64 || width > 4096 || width % 4)
    throw Error('宽度须为 64 至 4096 之间的 4 的倍数')
}

/** Both the inline worker and the CLI use these encoders. Allocate pixel
 * lookup tables only when a raster is requested. */
export class Files {
  model: Model
  recipe: Recipe
  options: Required<Options>
  private cache?: Texture
  constructor(model: Model, recipe: Recipe, options: Options = {}, cache?: Texture) {
    validateOptions(options, model.level)
    this.model = model
    this.recipe = decode(recipe)
    if (
      recipe.windows.length !== model.level ||
      Object.keys(this.recipe.config).some((key) => {
        const k = key as keyof typeof model.config
        return this.recipe.config[k] !== model.config[k]
      })
    )
      throw Error('导出配方与当前模型不匹配')
    const { layer = 'natural', width = 2048, density = 1, relief = true } = options
    this.options = { layer, width, density, relief }
    if (cache?.grid.width === width && cache.grid.mesh === model.mesh) this.cache = cache
  }
  get texture() {
    return (this.cache ??= new Texture(new Grid(this.model.mesh, this.options.width)))
  }
  async encode(format: Asset): Promise<Output> {
    if (currentStep(this.recipe) !== this.model.state.step)
      throw Error('模型时间已变化，请使用当前配方导出')
    const p = this.model,
      { layer, width, density, relief } = this.options
    const file = (contents: Uint8Array | string, type: string, suffix: string) => ({
      contents,
      type,
      suffix,
    })
    switch (format) {
      case 'glb':
        return file(terrainGLB(p, vertexColors(p, layer)), 'model/gltf-binary', '-terrain.glb')
      case 'fields':
        return file(records(p, this.recipe), 'application/json', '-mesh.json')
      case 'rivers':
        return file(
          JSON.stringify(riverCollection(p, gates[p.level] * density)),
          'application/geo+json',
          '-rivers.geojson',
        )
      case 'texture': {
        const map = this.texture.draw(p, layer, relief)
        const data = await pngTexture(map, { layer, relief, projection: p.projection?.spec ?? 'lon-lat' })
        return file(data, 'image/png', '-' + layer + '-texture.png')
      }
      case 'tiff':
      case 'png16': {
        const t = this.texture
        const elevation = {
          values: t.sample(p),
          width,
          height: t.grid.height,
          window: p.projection?.spec,
        }
        if (format === 'tiff') return file(geotiff(elevation), 'image/tiff', '-elevation.tif')
        const { min, max, data } = await pngHeight(elevation)
        return file(data, 'image/png', '-h16_' + min.toFixed(3) + '_' + max.toFixed(3) + 'm.png')
      }
      default:
        throw Error('不支持的文件格式')
    }
  }
}
