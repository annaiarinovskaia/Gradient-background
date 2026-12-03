/**
 * Transition curves. Values come from the motion skill's token table, not invented:
 *  - inOut: strong ease-in-out, the default for something morphing in place on screen
 *  - out:   strong ease-out, feels snappier (starts fast)
 *  - drawer: iOS-like drawer curve, closest to a native push
 */
export const CURVES = {
  inOut: { label: 'Strong ease-in-out (default)', bezier: [0.77, 0, 0.175, 1] },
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
