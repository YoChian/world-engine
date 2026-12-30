import { type RiverEpoch, type RiverChanges, change, compareRivers } from './difference.ts'

type TurnSite = {
  node: number
  turns: number
  peak_m3_s: number
  first_turn: number
  last_turn: number
  return_steps: number[]
  close_returns: number
  wet_returns: number
}
function tally() {
  return {
    both: 0,
    turned: 0,
    appeared: 0,
    disappeared: 0,
    above: 0,
    below: 0,
    marine: 0,
    moved: 0,
    eligible: 0,
    returning: 0,
    close_returns: 0,
    wet_returns: 0,
  }
}
type Interval = ReturnType<typeof tally> & RiverChanges['counts'] & { step: number }

/** Track consecutive model epochs, never interpolated video frames.
 * Keep just the endpoints, previous direction and event counters, even
 * when the selected interval spans the entire age of a planet. */
export class History {
  first: RiverEpoch
  last: RiverEpoch
  gate: number
  spacing: number
  distance: (i: number, j: number) => number
  private turnedFrom: Int32Array
  sites = new Map<number, TurnSite>()
  intervals: Interval[] = []
  counts = tally()
  constructor(
    initial: RiverEpoch,
    gate: number,
    spacing: number,
    distance: (i: number, j: number) => number,
  ) {
    this.first = this.last = initial
    this.turnedFrom = new Int32Array(initial.z.length).fill(-1)
    this.gate = gate
    this.spacing = spacing
    this.distance = distance
  }
  append(b: RiverEpoch) {
    const a = this.last
    if (b.step !== a.step + 1) throw Error('河网历史必须逐步连续')
    const { flags, counts } = compareRivers(a, b, this.gate, this.spacing, this.distance)
    const row = { ...tally(), ...counts, step: b.step }
    for (let i = 0; i < flags.length; i++) {
      const prior = this.turnedFrom[i]
      const bits = flags[i]
      // A recorded turn required visibility at the first two epochs.
      // At the third, re-test visibility even if the receiver is the same.
      if (prior >= 0 && b.receiver[i] >= 0 && !b.flooded[i] && b.branch[i] >= this.gate) {
        row.eligible++
        if (prior === b.receiver[i]) {
          const item = this.sites.get(i)!
          item.return_steps.push(b.step)
          row.returning++
          if (bits & change.close) {
            row.close_returns++
            item.close_returns++
          }
          if (bits & change.wet) {
            row.wet_returns++
            item.wet_returns++
          }
        }
      }
      this.turnedFrom[i] = bits & change.turned ? a.receiver[i] : -1
      if (bits & change.turned) {
        let item = this.sites.get(i)
        if (!item) {
          item = {
            node: i,
            turns: 0,
            peak_m3_s: 0,
            first_turn: b.step,
            last_turn: b.step,
            return_steps: [],
            close_returns: 0,
            wet_returns: 0,
          }
          this.sites.set(i, item)
        }
        item.turns++
        item.last_turn = b.step
        item.peak_m3_s = Math.max(item.peak_m3_s, a.branch[i], b.branch[i])
      }
    }
    for (const key of Object.keys(this.counts) as (keyof typeof this.counts)[])
      this.counts[key] += row[key]
    this.intervals.push(row)
    this.last = b
    return row
  }
  result() {
    const a = this.first,
      b = this.last
    const list = Array.from(this.sites.values(), (item) => {
      const i = item.node
      const same =
        a.receiver[i] === b.receiver[i] &&
        a.receiver[i] >= 0 &&
        !a.flooded[i] &&
        !b.flooded[i] &&
        Math.min(a.branch[i], b.branch[i]) >= this.gate
      return { ...item, return_steps: item.return_steps.slice(), same_receiver_at_ends: same }
    }).sort(
      (a, b) =>
        b.return_steps.length - a.return_steps.length ||
        b.turns - a.turns ||
        b.peak_m3_s - a.peak_m3_s ||
        a.node - b.node,
    )
    return {
      counts: {
        ...this.counts,
        turned_nodes: list.length,
        returning_nodes: list.filter((s) => s.return_steps.length).length,
        same_receiver_at_ends: list.filter((s) => s.same_receiver_at_ends).length,
      },
      intervals: this.intervals.slice(),
      sites: list,
    }
  }
}
