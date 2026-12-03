/**
 * The gradient logic: colour = what the screen is about (topic),
 * amount of colour = how important the screen is (level),
 * position = follows the content (accents only where the screen is empty).
 */
import { GRID, POINT_COUNT } from './mesh/mesh'
import type { Pt } from './project'

/** What a palette colour stands for */
export type ColorRole = 'base' | 'red' | 'yellow' | 'amber' | 'pink'
export const ROLE_LABELS: Record<ColorRole, string> = {
  base: 'Base',
  red: 'Brand red',
  yellow: 'Energy yellow',
  amber: 'Amber',
  pink: 'People pink',
}
/** Roles of the GALVANY Brand palette, in palette order */
export const GALVANY_ROLES: ColorRole[] = ['base', 'yellow', 'red', 'pink', 'amber']

export type Topic = 'brand' | 'heat' | 'energy' | 'people'
export const TOPICS: Record<Topic, { label: string; colors: ColorRole[]; why: string }> = {
  brand: {
    label: 'Brand / overview',
    colors: ['red', 'amber', 'yellow', 'pink'],
    why: 'The GALVANY promise (warmth, Free Heat, welcome). The full mix, red leading.',
  },
  heat: {
    label: 'Heat',
    colors: ['red', 'amber'],
    why: 'Heat and the heating system: red and amber.',
  },
  energy: {
    label: 'Energy & value',
    colors: ['yellow', 'amber'],
    why: 'Electricity, savings and kWh earned: yellow and amber.',
  },
  people: {
    label: 'People & care',
    colors: ['pink', 'amber'],
    why: 'Contact person, service, personal progress: pink, with amber only to point at the next step.',
  },
}

export type Level = 'strong' | 'light' | 'calm'
export const LEVELS: Record<Level, { label: string; max: number; red: boolean; edgesOnly: boolean; why: string }> = {
  strong: {
    label: 'Strong',
    max: 5,
    red: true,
    edgesOnly: false,
    why: 'Overview or rare good-news moment: up to 5 accent points, red allowed.',
  },
  light: {
    label: 'Light',
    max: 3,
    red: false,
    edgesOnly: false,
    why: 'Topic screen: up to 3 accent points in the topic colours, no red.',
  },
  calm: {
    label: 'Calm',
    max: 2,
    red: false,
    edgesOnly: true,
    why: 'People may be nervous or concentrating (contracts, payments, errors): up to 2 accent points, only at the edges, no red.',
  },
}

const isEdge = (i: number) => {
  const col = i % GRID, row = Math.floor(i / GRID)
  return col === 0 || col === GRID - 1 || row === 0 || row === GRID - 1
}

/** Rule violations for one screen, in plain words */
export function checkScreen(points: Pt[], roles: ColorRole[], topic?: Topic, level?: Level): string[] {
  if (!topic || !level) return []
  const issues: string[] = []
  const L = LEVELS[level]
  const T = TOPICS[topic]
  const accents = points.map((p, i) => ({ i, role: roles[p.c] ?? 'base' })).filter((a) => a.role !== 'base')
  if (accents.length > L.max) {
    issues.push(`${L.label} screens use at most ${L.max} accent points; this one has ${accents.length}.`)
  }
  if (!L.red && accents.some((a) => a.role === 'red')) {
    issues.push(`Red is kept for Strong screens (it is also the colour of buttons, badges and alerts).`)
  }
  const off = [...new Set(accents.map((a) => a.role).filter((r) => !T.colors.includes(r)))]
  if (off.length) {
    issues.push(`${off.map((r) => ROLE_LABELS[r]).join(', ')} isn't a colour of the ${T.label} topic.`)
  }
  if (L.edgesOnly && accents.some((a) => !isEdge(a.i))) {
    issues.push(`Calm screens keep colour at the edges; move the accent out of the middle.`)
  }
  return issues
}

export const countAccents = (points: Pt[], roles: ColorRole[]) =>
  points.filter((p) => (roles[p.c] ?? 'base') !== 'base').length

/**
 * How empty each area of the visible screen is (1 = only background), from the
 * screen image compared with its background colour. Grid of `cols` x `rows`.
 */
export async function emptinessMap(blob: Blob, bgKey: string, cols = 39, rows = 84): Promise<number[][]> {
  const bitmap = await createImageBitmap(blob)
  // Only the part the phone shows: the image covers the width, aligned to the top
  const visibleH = Math.min(bitmap.height, (bitmap.width * 844) / 390)
  const canvas = new OffscreenCanvas(cols, rows)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0, bitmap.width, visibleH, 0, 0, cols, rows)
  bitmap.close()
  const d = ctx.getImageData(0, 0, cols, rows).data
  const k = [1, 3, 5].map((o) => parseInt(bgKey.slice(o, o + 2), 16))
  const map: number[][] = []
  for (let y = 0; y < rows; y++) {
    const row: number[] = []
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4
      const dist = d[i + 3] < 128 ? 0 : Math.hypot(d[i] - k[0], d[i + 1] - k[1], d[i + 2] - k[2])
      row.push(dist < 10 ? 1 : 0)
    }
    map.push(row)
  }
  return map
}

/** Average emptiness in a radius around a point (percent coordinates) */
function emptinessAt(map: number[][] | null, x: number, y: number, radius = 14): number {
  if (!map) return 1
  const rows = map.length, cols = map[0].length
  let sum = 0, n = 0
  for (let yy = 0; yy < rows; yy++) {
    for (let xx = 0; xx < cols; xx++) {
      const px = ((xx + 0.5) / cols) * 100
      const py = ((yy + 0.5) / rows) * 100
      // Distances in screen units (the phone is ~2.2x taller than wide)
      const dx = (px - x) * 0.46
      const dy = py - y
      if (dx * dx + dy * dy > radius * radius) continue
      sum += map[yy][xx]
      n++
    }
  }
  return n ? sum / n : 1
}

/**
 * Proposes a layout for a topic and level: a regular grid, accents on the
 * emptiest spots (edges preferred, the middle only when it's really empty),
 * colours from the topic, red first on Strong screens.
 */
export function suggestLayout(
  topic: Topic,
  level: Level,
  roles: ColorRole[],
  map: number[][] | null,
): Pt[] {
  const L = LEVELS[level]
  const T = TOPICS[topic]
  const allowed = T.colors.filter((r) => (r === 'red' ? L.red : true))
  const slots = allowed
    .map((r) => roles.indexOf(r))
    .filter((i) => i > 0)
  const step = 100 / (GRID - 1)
  const points: Pt[] = []
  for (let i = 0; i < POINT_COUNT; i++) {
    points.push({ x: (i % GRID) * step, y: Math.floor(i / GRID) * step, c: 0 })
  }
  if (!slots.length) return points

  // Interior points move toward the emptiest nearby spot, so the colour lands in gaps
  if (map) {
    for (const i of [5, 6, 9, 10]) {
      let best = { x: points[i].x, y: points[i].y, e: emptinessAt(map, points[i].x, points[i].y) }
      for (let dy = -15; dy <= 15; dy += 5) {
        for (let dx = -12; dx <= 12; dx += 4) {
          const x = points[i].x + dx, y = points[i].y + dy
          const e = emptinessAt(map, x, y)
          if (e > best.e + 0.03) best = { x, y, e }
        }
      }
      points[i].x = Math.round(best.x)
      points[i].y = Math.round(best.y)
    }
  }

  const count = level === 'strong' ? 4 : level === 'light' ? 2 : 1
  const candidates = points
    .map((p, i) => ({
      i,
      score:
        emptinessAt(map, p.x, p.y) +
        (isEdge(i) ? 0.15 : 0) + // edges disturb the content least
        (Math.floor(i / GRID) === 0 ? 0.1 : 0) + // the top is usually the calmest place for colour
        (i === 0 || i === GRID * GRID - GRID ? -0.2 : 0), // left corners sit behind the back button / tab bar
    }))
    .filter((c) => !L.edgesOnly || isEdge(c.i))
    .sort((a, b) => b.score - a.score)

  // Keep accents apart, so they read as soft glows rather than stripes; fill up if the screen is crowded
  const apart = (a: number, b: number) =>
    Math.abs((a % GRID) - (b % GRID)) + Math.abs(Math.floor(a / GRID) - Math.floor(b / GRID)) >= 2
  const picked: number[] = []
  for (const c of candidates) if (picked.length < count && picked.every((j) => apart(j, c.i))) picked.push(c.i)
  for (const c of candidates) if (picked.length < count && !picked.includes(c.i)) picked.push(c.i)
  picked.forEach((i, k) => (points[i].c = slots[k % slots.length]))
  return points
}

export function rationale(topic?: Topic, level?: Level) {
  if (!topic || !level) return ''
  return `${TOPICS[topic].label}, ${LEVELS[level].label}. ${TOPICS[topic].why} ${LEVELS[level].why}`
}
