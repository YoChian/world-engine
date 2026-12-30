import { Model } from './engine/model.ts'
import { MAX_STEP } from './engine/fields.ts'
import { channelDepth, channelThreshold } from './engine/channels.ts'
import { Raster } from './view/raster.ts'
import type { Request, Reply } from './protocol.ts'

let model: Model, raster: Raster
const checkpoints = new Map<number, ReturnType<Model['snapshot']>>()
const interval = 20

function send(reply: Reply, transfer: Transferable[] = []) {
  self.postMessage(reply, { transfer })
}
function seek(target: number) {
  const current = model.state.step
  const start = Math.floor(target / interval) * interval
  for (let key = start; key >= 0; key -= interval) {
    const checkpoint = checkpoints.get(key)
    if (!checkpoint) continue
    if (current > target || current < key) model.restore(checkpoint)
    break
  }
  while (model.state.step < target) {
    const left = interval - (model.state.step % interval)
    model.advance(Math.min(left, target - model.state.step))
    if (model.state.step % interval === 0) checkpoints.set(model.state.step, model.snapshot())
    if (target - current > interval) send({ kind: 'progress', step: model.state.step, target })
  }
}

function exportWorld() {
  const { mesh: m, state: s, flow: f } = model
  const data = {
    version: 2,
    params: model.params,
    step: s.step,
    dtYears: model.dtYears,
    timeYears: model.dtYears * s.step,
    channelHistory:
      model.params.routing === 'channels'
        ? {
            thresholdM3PerYear: channelThreshold,
            depthM: channelDepth,
            lastReceiver: s.channelTo,
            lowWithoutUpliftM: s.channelLow,
          }
        : undefined,
    coordinates: 'local metres from NW, positive x east, y south, sea level 0 m',
    units: {
      area: 'm2',
      length: 'm',
      heights: 'm',
      rainfall: 'mm/yr',
      runoff: 'm/yr',
      discharge: 'm3/yr',
      sedimentVolume: 'm3',
    },
    mesh: {
      width: m.width,
      height: m.height,
      xy: m.xy,
      triangles: m.triangles,
      area: m.area,
      boundary: m.boundary,
      offsets: m.offsets,
      neighbors: m.neighbors,
      lengths: m.lengths,
    },
    fields: {
      bedrock: s.bed,
      sediment: s.sediment,
      surface: s.z,
      uplifted: s.uplifted,
      eroded: s.eroded,
      forcing: s.forcing,
      resistance: s.resistance,
      rainfall: s.rainfall,
      runoff: s.runoff.map((r, i) => (f.receiver[i] < 0 ? 0 : r)),
      spillSurface: f.level,
      receiver: f.receiver,
      weights: f.weights,
      downstreamFirst: f.order,
      discharge: f.discharge,
      ocean: f.ocean,
    },
    budget: model.budget(),
  }
  return JSON.stringify(data, (_, v) =>
    ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : v,
  )
}

self.onmessage = ({ data: r }: MessageEvent<Request>) => {
  try {
    if (r.kind === 'export') {
      send({ kind: 'file', json: exportWorld() })
      return
    }
    if (r.kind === 'start') {
      model = new Model(r.params)
      checkpoints.clear()
      checkpoints.set(0, model.snapshot())
      raster = new Raster(model.mesh)
    }
    seek(Math.max(0, Math.min(MAX_STEP, Math.round(r.step))))
    const { state: s, mesh: m, flow: f } = model
    const pixels = raster.render(model, r.layer)
    send(
      {
        kind: 'frame',
        layer: r.layer,
        step: s.step,
        pixels,
        width: raster.w,
        height: raster.h,
        geometry:
          r.kind === 'start'
            ? {
                xy: m.xy,
                triangles: m.triangles,
                offsets: m.offsets,
                neighbors: m.neighbors,
                w: m.width,
                h: m.height,
              }
            : undefined,
        z: s.z,
        eroded: s.eroded,
        sediment: s.sediment,
        rainfall: s.rainfall,
        resistance: s.resistance,
        discharge: f.discharge,
        receiver: f.receiver,
        weights: f.weights,
        aggradation:
          model.params.routing === 'channels'
            ? s.z.map((z, i) =>
                s.channelTo[i] < 0 ? -1 : Math.max(0, z - s.uplifted[i] - s.channelLow[i]),
              )
            : undefined,
        level: f.level,
        ocean: f.ocean,
        budget: model.budget(),
      },
      [pixels.buffer],
    )
  } catch (e) {
    send({ kind: 'error', message: String(e) })
  }
}
