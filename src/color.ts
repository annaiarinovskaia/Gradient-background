/**
 * Colour helpers. Tone adjustments and transition blending happen in OKLab/OKLCH,
 * so hue shifts keep perceived lightness and morphs between two colours don't
 * pass through grey mud.
 */
import type { RGB } from './mesh/mesh'

export type Lab = [L: number, a: number, b: number]

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

export function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export function rgbToHex([r, g, b]: RGB): string {
  const h = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`
}

export function rgbToLab([r, g, b]: RGB): Lab {
  const lr = toLinear(r), lg = toLinear(g), lb = toLinear(b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

export function labToRgb([L, a, b]: Lab): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    clamp01(toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
    clamp01(toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
    clamp01(toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)),
  ]
}

export interface Tone {
  /**
   * 0..100: a white layer at this opacity over every colour, exactly like a
   * white fill at X % in Figma. Makes the gradient softer and less intense.
   */
  white: number
}

export const NEUTRAL_TONE: Tone = { white: 0 }

/** Applies the global tone (white overlay) to one palette colour */
export function applyTone(hex: string, tone: Tone): string {
  if (tone.white <= 0) return hex
  // Plain sRGB blend with white, the same maths as a white layer in Figma
  const k = tone.white / 100
  return rgbToHex(hexToRgb(hex).map((v) => v + (1 - v) * k) as RGB)
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
