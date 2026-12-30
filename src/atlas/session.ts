import { Planet, statistics, checkBalance } from '../planet/world.ts'
import { Patch } from '../nesting/patch.ts'
import { type Recipe, decode } from './recipe.ts'

export type Model = Planet | Patch
type Checkpoint = ReturnType<Model['snapshot']>
type History = { model: Model; key: string; states: Map<number, Checkpoint> }
export type Progress = { level: number; step: number; target: number; building: boolean }
export class Atlas {
  history: History[] = []
  active?: Recipe
  get model() {
    if (!this.history.length) throw Error('世界尚未生成')
    return this.history.at(-1)!.model
  }
  *select(value: Recipe): Generator<Progress, Model> {
    const r = decode(value)
    for (let level = 0; level <= r.windows.length; level++) {
      const where = r.windows[level - 1]
      const target = level ? where.step : r.worldStep
      const key = level ? [where.lon, where.lat].join('/') : JSON.stringify(r.config)
      let row = this.history[level]
      if (!row || row.key !== key) {
        this.history.length = level
        yield { level, step: 0, target, building: true }
        const model = level ? new Patch(this.model, where) : new Planet(r.config)
        row = { key, model, states: new Map([[0, model.snapshot()]]) }
        this.history.push(row)
      }
      const { model, states } = row
      if (model.state.step !== target) {
        this.history.length = level + 1
        let at = model.state.step > target ? 0 : model.state.step
        for (const t of states.keys()) if (t <= target && t > at) at = t
        if (at !== model.state.step) {
          const snapshot = states.get(at)!
          if (model instanceof Planet) {
            if (!('root' in snapshot)) throw Error('行星快照无效')
            model.restore(snapshot)
          } else model.restore(snapshot)
        }
        while (model.state.step < target) {
          yield { level, step: model.state.step, target, building: false }
          model.advance()
          if (model.state.step % (level ? 10 : 5) === 0) states.set(model.state.step, model.snapshot())
        }
      }
      checkBalance(statistics(model))
    }
    this.history.length = r.windows.length + 1
    this.active = r
    return this.model
  }
}
