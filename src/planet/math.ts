import { dmath } from '@pocketrts/determinism'

// A few ulps of variation in one globe can become a different valley mesh
// after four refinements. Use the same operations when generating data in
// Node and the browser. No changes to global Math or to the legacy demo.
export const { sin, cos, atan2, exp, log, hypot, pow } = dmath
export const atan = (x: number) => atan2(x, 1)
// Avoid cancellation in 1-x² at either pole.
export const acos = (x: number) => atan2(Math.sqrt((1 - x) * (1 + x)), x)
export function tanh(x: number) {
  if (Math.abs(x) < 1e-6) return x * (1 - (x * x) / 3)
  const e = exp(-2 * Math.abs(x))
  return (Math.sign(x) * (1 - e)) / (1 + e)
}
export const log1p = (x: number) => (Math.abs(x) < 1e-6 ? x * (1 - x / 2 + (x * x) / 3) : log(1 + x))

// The random meander phase may be as large as ~1.6e7 radians. The high
// constant has enough trailing zero bits for k*hi to remain exact over
// this range, with the low constant accounting for the remainder of 2π.
export function phaseSin(angle: number) {
  const hi = 6.283185303211212
  const lo = 3.9683743187221615e-9
  const k = Math.round(angle / (2 * Math.PI))
  return sin(angle - k * hi - k * lo)
}
