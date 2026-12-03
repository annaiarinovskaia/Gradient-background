/**
 * Transition curves. Values come from the motion skill's token table, not invented:
 *  - gentle: ease-in-out cubic (Flutter Curves.easeInOutCubic), the default for the
 *    background morph: the colour visibly flows instead of jumping in the middle
 *  - inOut: strong ease-in-out, packs the change into the middle (states use it to settle)
 *  - out:   strong ease-out, feels snappier (starts fast)
 *  - drawer: iOS-like drawer curve, closest to a native push
 */
export const CURVES = {
  gentle: { label: 'Gentle ease-in-out (default)', bezier: [0.645, 0.045, 0.355, 1] },
  inOut: { label: 'Strong ease-in-out', bezier: [0.77, 0, 0.175, 1] },
  out: { label: 'Strong ease-out', bezier: [0.23, 1, 0.32, 1] },
  drawer: { label: 'iOS drawer', bezier: [0.32, 0.72, 0, 1] },
} as const

export type CurveId = keyof typeof CURVES

/** Evaluates a CSS cubic-bezier(x1, y1, x2, y2) at progress x (0-1) */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t
  const sy = (t: number) => ((ay * t + by) * t + cy) * t
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx
  return (x: number) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let t = x
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x
      const d = dx(t)
      if (Math.abs(err) < 1e-6) return sy(t)
      if (Math.abs(d) < 1e-6) break
      t -= err / d
    }
    // Fallback: bisection
    let lo = 0, hi = 1
    t = x
    for (let i = 0; i < 30; i++) {
      if (sx(t) < x) lo = t
      else hi = t
      t = (lo + hi) / 2
    }
    return sy(t)
  }
}

export function curveFn(id: CurveId) {
  const [a, b, c, d] = CURVES[id].bezier
  return cubicBezier(a, b, c, d)
}

export function cssCurve(id: CurveId) {
  return `cubic-bezier(${CURVES[id].bezier.join(', ')})`
}

/** Smootherstep (Perlin): the prototype's curve for ambient and smooth blends */
export const smootherstep = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
/** Ease-in-out cubic, exact (Flutter Curves.easeInOutCubic): the prototype's fast blend */
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/**
 * Blend types from the Background Blend Prototype. Each screen picks one;
 * the durations live in project.motion.
 */
export const BLENDS = {
  ambient: { label: 'Ambient (slow, ends on the drift beat)', ease: smootherstep },
  smooth: { label: 'Smooth', ease: smootherstep },
  fast: { label: 'Fast (alerts)', ease: easeInOutCubic },
} as const
export type Blend = keyof typeof BLENDS
