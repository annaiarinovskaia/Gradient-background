/**
 * States on top of a screen's gradient. The colour gathers at the screen edges
 * like a soft frame, so text, numbers and charts in the middle stay readable.
 */
import { GRID } from './mesh/mesh'
import { hexToRgb, rgbToHex, lerp, rgbToLab, type Lab } from './color'
import type { Project } from './project'
import type { ColorRole } from './rules'

export type StateKey = 'error' | 'warning' | 'success'
export type ViewState = 'normal' | StateKey
export const STATE_KEYS: StateKey[] = ['error', 'warning', 'success']

export const STATES: Record<StateKey, { label: string; role: ColorRole; fallback: string; strength: number; where: string; weight: (i: number) => number }> = {
  error: {
    label: 'Error',
    role: 'red',
    fallback: '#ff432b',
    strength: 1,
    where: 'all edges',
    weight: (i) => edgeWeight(i),
  },
  warning: {
    label: 'Warning',
    role: 'amber',
    fallback: '#ffa31b',
    strength: 0.8,
    where: 'all edges',
    weight: (i) => edgeWeight(i),
  },
  success: {
    // Quiet confirmation, not a celebration: only from the bottom
    label: 'Success',
    role: 'yellow',
    fallback: '#ffc474',
    strength: 0.75,
    where: 'bottom edge and lower sides',
    weight: (i) => {
      const row = Math.floor(i / GRID), col = i % GRID
      if (row === GRID - 1) return 1
      if (row === GRID - 2 && (col === 0 || col === GRID - 1)) return 0.6
      return 0
    },
  },
}

function edgeWeight(i: number) {
  const row = Math.floor(i / GRID), col = i % GRID
  const edgeX = col === 0 || col === GRID - 1
  const edgeY = row === 0 || row === GRID - 1
  if (edgeX && edgeY) return 1 // corners
  if (edgeX || edgeY) return 0.8
  return 0.1 // the middle only takes a hint of it
}

/**
 * The state colour: the palette colour with that role, with only half the white
 * overlay, so an error stays recognisable while matching the soft gradients.
 */
export function stateColor(p: Project, key: StateKey): string {
  const def = STATES[key]
  const idx = p.roles.indexOf(def.role)
  const hex = idx >= 0 ? p.palette[idx] : def.fallback
  const k = p.tone.white / 200
  return rgbToHex(hexToRgb(hex).map((v) => v + (1 - v) * k) as [number, number, number])
}

export function applyState<T extends { lab: Lab }>(frame: T[], p: Project, state: ViewState): T[] {
  if (state === 'normal') return frame
  const def = STATES[state]
  const target = rgbToLab(hexToRgb(stateColor(p, state)))
  const k = (def.strength * p.states.intensity) / 100
  return frame.map((pt, i) => {
    const w = def.weight(i) * k
    if (!w) return pt
    return { ...pt, lab: [lerp(pt.lab[0], target[0], w), lerp(pt.lab[1], target[1], w), lerp(pt.lab[2], target[2], w)] as Lab }
  })
}
