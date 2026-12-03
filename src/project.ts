import { GRID, POINT_COUNT } from './mesh/mesh'
import { NEUTRAL_TONE, applyTone, type Tone } from './color'
import { BLENDS, type Blend } from './easing'
import { STATES, STATE_KEYS, stateColor } from './states'
import { GALVANY_ROLES, LEVELS, TOPICS, rationale, type ColorRole, type Level, type Topic } from './rules'

/** A mesh point; `c` is an index into the shared palette, so palette and tone edits apply to every screen */
export interface Pt {
  x: number
  y: number
  c: number
}

export interface Screen {
  id: string
  name: string
  seed: number
  points: Pt[]
  /** Whether a screen image is stored for this screen (in IndexedDB) */
  hasImage: boolean
  /** The screen's own background colour that gets cut out; detected on import, editable */
  bgKey?: string
  /** What the screen is about: decides which colours it uses */
  topic?: Topic
  /** How important the screen is: decides how much colour it gets */
  level?: Level
  /** How the gradient blends in when the user arrives on this screen */
  blend?: Blend
}

/**
 * How the screen image sits on the gradient:
 *  cutout   - the screen's background colour is removed, UI stays solid on top (default)
 *  multiply - white parts go see-through, but light UI gets tinted too
 *  normal   - the image as it is (for PNGs exported with a transparent background)
 */
export type OverlayMode = 'cutout' | 'multiply' | 'normal'

export interface Project {
  version: 1
  palette: string[]
  /** What each palette colour stands for (same order as the palette) */
  roles: ColorRole[]
  tone: Tone
  grain: number
  screens: Screen[]
  /**
   * Motion, taken from the colleague's Background Blend Prototype:
   * drift = the points wander slowly on sine waves while the screen is open,
   * blends = how long a change of gradient takes (per screen: ambient, smooth or fast)
   */
  motion: {
    drift: boolean
    /** Border points drift too (off their edge), so the colour moves around the whole screen */
    edges: boolean
    /** How far each point wanders, in percent of the screen */
    amplitude: number
    /** One full drift loop, in seconds */
    loopSeconds: number
    /** Ambient blends end on one of these beats of the loop */
    keyframes: number
    ambientMinSeconds: number
    smoothSeconds: number
    fastSeconds: number
  }
  /** How strongly error/warning/success show at the screen edges. They appear with the fast blend and leave with the smooth one. */
  states: { intensity: number }
  overlay: { show: boolean; mode: OverlayMode; opacity: number; tolerance: number }
}

/** GALVANY Brand palette and its hand-made layout, from the mesh-gradient-tool */
export const GALVANY_PALETTE = ['#e8e8ee', '#ffc474', '#ff432b', '#ffd8de', '#ffa31b']
const GALVANY_LAYOUT: [number, number, number][] = [
  [0, 0, 0], [33, 0, 0], [67, 0, 1], [100, 0, 0],
  [0, 33, 0], [33, 33, 0], [84, 52, 2], [100, 30, 0],
  [0, 67, 0], [33, 70, 0], [76, 92, 0], [100, 74, 4],
  [0, 100, 3], [33, 100, 0], [66, 100, 0], [100, 100, 0],
]

export const uid = () => Math.random().toString(36).slice(2, 10)

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Seeded layout: even grid with a jittered interior, mostly the base colour (index 0)
 * and a few accent blobs. Same approach as the mesh-gradient-tool randomizer.
 */
export function randomLayout(paletteSize: number, seed: number): Pt[] {
  const rand = mulberry32(seed)
  const step = 100 / (GRID - 1)
  const pts: Pt[] = []
  for (let i = 0; i < POINT_COUNT; i++) {
    const col = i % GRID, row = Math.floor(i / GRID)
    const edgeX = col === 0 || col === GRID - 1
    const edgeY = row === 0 || row === GRID - 1
    const j = () => (rand() * 2 - 1) * 12
    pts.push({ x: edgeX ? col * step : col * step + j(), y: edgeY ? row * step : row * step + j(), c: 0 })
  }
  const accents = Math.max(1, paletteSize - 1)
  const count = 3 + Math.floor(rand() * 4)
  const order = [...pts.keys()].sort(() => rand() - 0.5)
  for (const i of order.slice(0, count)) pts[i].c = paletteSize > 1 ? 1 + Math.floor(rand() * accents) : 0
  return pts
}

export const galvanyLayout = (): Pt[] => GALVANY_LAYOUT.map(([x, y, c]) => ({ x, y, c }))

/** The prototype's values (Background Blend Prototype, config `v`) */
export const DEFAULT_MOTION: Project['motion'] = {
  drift: true,
  edges: true,
  amplitude: 10,
  loopSeconds: 30,
  keyframes: 4,
  ambientMinSeconds: 6,
  smoothSeconds: 3,
  fastSeconds: 0.7,
}

export function defaultProject(): Project {
  return {
    version: 1,
    palette: [...GALVANY_PALETTE],
    roles: [...GALVANY_ROLES],
    tone: { ...NEUTRAL_TONE },
    grain: 1.5,
    screens: [
      { id: uid(), name: 'Home', seed: 2024, points: galvanyLayout(), hasImage: false },
      { id: uid(), name: 'Tariffs', seed: 311, points: randomLayout(5, 311), hasImage: false },
      { id: uid(), name: 'Profile', seed: 87, points: randomLayout(5, 87), hasImage: false },
    ],
    motion: { ...DEFAULT_MOTION },
    states: { intensity: 60 },
    overlay: { show: true, mode: 'cutout', opacity: 1, tolerance: 6 },
  }
}

/** The final hex colours of the palette after the tone is applied */
export const tonedPalette = (p: Project) => p.palette.map((c) => applyTone(c, p.tone))

// ---- validation -----------------------------------------------------------------

const HEX = /^#[0-9a-f]{6}$/i
const num = (v: unknown, d: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, typeof v === 'number' && isFinite(v) ? v : d))

export function sanitize(input: unknown): Project | null {
  if (!input || typeof input !== 'object') return null
  const r = input as Record<string, any>
  const r0 = r
  const palette = Array.isArray(r.palette)
    ? r.palette.filter((c: unknown) => typeof c === 'string' && HEX.test(c)).map((c: string) => c.toLowerCase()).slice(0, 12)
    : []
  if (!palette.length || !Array.isArray(r.screens)) return null
  const screens: Screen[] = []
  for (const s of r.screens.slice(0, 60)) {
    if (!s || !Array.isArray(s.points) || s.points.length !== POINT_COUNT) continue
    screens.push({
      id: typeof s.id === 'string' ? s.id : uid(),
      name: typeof s.name === 'string' ? s.name.slice(0, 60) : 'Screen',
      seed: Math.round(num(s.seed, 1, 0, 1e9)),
      hasImage: s.hasImage === true,
      bgKey: typeof s.bgKey === 'string' && HEX.test(s.bgKey) ? s.bgKey.toLowerCase() : undefined,
      topic: s.topic in TOPICS ? s.topic : undefined,
      level: s.level in LEVELS ? s.level : undefined,
      blend: s.blend in BLENDS ? s.blend : undefined,
      points: s.points.map((p: any) => ({
        x: num(p?.x, 50, 0, 100),
        y: num(p?.y, 50, 0, 100),
        c: Math.round(num(p?.c, 0, 0, palette.length - 1)),
      })),
    })
  }
  if (!screens.length) return null
  const t = r.tone ?? {}
  const m = r.motion ?? {}
  const D = DEFAULT_MOTION
  return {
    version: 1,
    palette,
    roles: palette.map((_: string, i: number): ColorRole => {
      const r = Array.isArray(r0.roles) ? r0.roles[i] : undefined
      return ['base', 'red', 'yellow', 'amber', 'pink'].includes(r) ? r : i === 0 ? 'base' : (GALVANY_ROLES[i] ?? 'amber')
    }),
    tone: { white: num(t.white, 0, 0, 90) },
    grain: num(r.grain, 1.5, 0, 8),
    screens,
    motion: {
      drift: m.drift !== false,
      edges: m.edges !== false,
      amplitude: num(m.amplitude, D.amplitude, 0, 25),
      loopSeconds: num(m.loopSeconds, D.loopSeconds, 5, 120),
      keyframes: Math.round(num(m.keyframes, D.keyframes, 2, 12)),
      ambientMinSeconds: num(m.ambientMinSeconds, D.ambientMinSeconds, 1, 20),
      smoothSeconds: num(m.smoothSeconds, D.smoothSeconds, 0.5, 10),
      fastSeconds: num(m.fastSeconds, D.fastSeconds, 0.1, 3),
    },
    states: { intensity: num(r.states?.intensity, 60, 0, 100) },
    overlay: {
      show: r.overlay?.show !== false,
      mode: (['cutout', 'multiply', 'normal'].includes(r.overlay?.mode) ? r.overlay.mode : 'cutout') as OverlayMode,
      tolerance: num(r.overlay?.tolerance, 6, 0, 60),
      opacity: num(r.overlay?.opacity, 1, 0, 1),
    },
  }
}

// ---- persistence: project in localStorage, screen images in IndexedDB --------------

const KEY = 'screen-gradients:project'

export function loadProject(): Project {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return sanitize(JSON.parse(raw)) ?? defaultProject()
  } catch {
    /* storage unavailable */
  }
  return defaultProject()
}

export function saveProject(p: Project) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    /* storage unavailable */
  }
}

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('screen-gradients', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('images')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function putImage(id: string, blob: Blob | null) {
  try {
    const d = await db()
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction('images', 'readwrite')
      if (blob) tx.objectStore('images').put(blob, id)
      else tx.objectStore('images').delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    /* images then only live for this tab */
  }
}

export async function getImage(id: string): Promise<Blob | null> {
  try {
    const d = await db()
    return await new Promise((resolve) => {
      const req = d.transaction('images').objectStore('images').get(id)
      req.onsuccess = () => resolve((req.result as Blob) ?? null)
      req.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

// ---- hand-off export ---------------------------------------------------------------

/** Spec for developers: resolved colours per point, plus the transition tokens */
export function handoffJson(p: Project) {
  const colors = tonedPalette(p)
  return JSON.stringify(
    {
      format: 'galvany-screen-gradients',
      version: 1,
      note: '4x4 mesh, row-major. x/y in percent of the screen. Colours are final sRGB (tone applied). Render with the mesh-gradient-tool shader; blend by interpolating points (position linearly, colour in OKLab). Motion follows the Background Blend Prototype.',
      motion: {
        drift: p.motion.drift
          ? {
              amplitudePercent: p.motion.amplitude,
              loopSeconds: p.motion.loopSeconds,
              formula: 'per point i, u = time / loopSeconds: dx = A*(0.65*sin(2pi*(u + h(i,1))) + 0.35*sin(2pi*(2u + h(i,2)))), dy = A*(0.65*sin(2pi*(u + h(i,3))) + 0.35*sin(2pi*(3u + h(i,4)))), h(a,b) = fract(sin(a*127.1 + b*311.7)*43758.5453). Positions only.' + (p.motion.edges ? ' All 16 points drift, border points included; where a border point moves inside the screen, the edge colour is stretched outward to the screen edge (no gaps).' : ' Border points stay on their edge.'),
            }
          : null,
        blends: {
          ambient: { minSeconds: p.motion.ambientMinSeconds, endsOnBeat: `one of ${p.motion.keyframes} beats per ${p.motion.loopSeconds} s loop`, curve: 'smootherstep' },
          smooth: { seconds: p.motion.smoothSeconds, curve: 'smootherstep' },
          fast: { seconds: p.motion.fastSeconds, curve: 'easeInOutCubic' },
        },
        reducedMotion: 'no drift; every change crossfades in 200 ms',
      },
      states: {
        note: 'A state is a layer on the current screen: its colour is mixed into the edge points (corners fully), the middle stays calm. It resets when the screen changes. The message on screen must still say what happened.',
        enter: 'fast blend',
        exit: 'smooth blend',
        list: STATE_KEYS.map((k) => ({
          state: k,
          color: stateColor(p, k),
          strength: +((STATES[k].strength * p.states.intensity) / 100).toFixed(2),
          where: STATES[k].where,
        })),
      },
      grain: p.grain,
      palette: colors,
      logic: 'Colour = what the screen is about (topic). Amount of colour = how important it is (level). Position = follows the content: accents only in empty areas, never behind text, numbers or charts.',
      screens: p.screens.map((s) => ({
        name: s.name,
        topic: s.topic ?? null,
        level: s.level ?? null,
        why: rationale(s.topic, s.level) || null,
        blend: s.blend ?? 'ambient',
        points: s.points.map((pt) => ({ x: +pt.x.toFixed(2), y: +pt.y.toFixed(2), color: colors[pt.c] })),
      })),
    },
    null,
    2,
  )
}

/** The same data as a Dart file, ready to drop into the Flutter app */
export function handoffDart(p: Project) {
  const colors = tonedPalette(p)
  const id = (name: string) => {
    const words = name.replace(/[^a-zA-Z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean)
    const s = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w.toLowerCase())).join('')
    return /^[a-z]/.test(s) ? s : 'screen' + s
  }
  const col = (hex: string) => `Color(0xFF${hex.slice(1).toUpperCase()})`
  const lines = [
    '// Generated by the screen gradient tool. 4x4 mesh, row-major; x/y are 0-1 of the screen.',
    "import 'package:flutter/widgets.dart';",
    '',
    '/// How a screen\'s gradient blends in when the user arrives on it.',
    'enum GradientBlend { ambient, smooth, fast }',
    '',
    'class MeshPoint {',
    '  const MeshPoint(this.x, this.y, this.color);',
    '  final double x;',
    '  final double y;',
    '  final Color color;',
    '}',
    '',
    'class ScreenGradients {',
    `  static const grain = ${p.grain};`,
    '',
    '  // Drift (Background Blend Prototype): points wander on sine waves, positions only.',
    `  static const driftEnabled = ${p.motion.drift};`,
    `  static const driftEdges = ${p.motion.edges}; // border points drift too; fill the screen edge with the edge colour`,
    `  static const driftAmplitude = ${p.motion.amplitude}; // percent of the screen`,
    `  static const driftLoop = Duration(milliseconds: ${Math.round(p.motion.loopSeconds * 1000)});`,
    `  static const driftKeyframes = ${p.motion.keyframes}; // ambient blends end on one of these beats`,
    '',
    '  // Blends: ambient and smooth use smootherstep, fast uses Curves.easeInOutCubic.',
    `  static const ambientMin = Duration(milliseconds: ${Math.round(p.motion.ambientMinSeconds * 1000)});`,
    `  static const smoothBlend = Duration(milliseconds: ${Math.round(p.motion.smoothSeconds * 1000)});`,
    `  static const fastBlend = Duration(milliseconds: ${Math.round(p.motion.fastSeconds * 1000)});`,
    '',
    '  // States: mix the colour into the edge points (corners fully), the middle stays calm.',
    '  // They appear with the fast blend and go back to normal with the smooth blend.',
    ...STATE_KEYS.map(
      (k) =>
        `  static const ${k}Color = Color(0xFF${stateColor(p, k).slice(1).toUpperCase()}); // strength ${((STATES[k].strength * p.states.intensity) / 100).toFixed(2)}, ${STATES[k].where}`,
    ),
    '',
  ]
  for (const s of p.screens) {
    lines.push(`  /// ${s.name}`)
    const why = rationale(s.topic, s.level)
    if (why) lines.push(`  /// ${why}`)
    lines.push(`  static const ${id(s.name)}Blend = GradientBlend.${s.blend ?? 'ambient'};`)
    lines.push(`  static const ${id(s.name)} = <MeshPoint>[`)
    for (const pt of s.points) {
      lines.push(`    MeshPoint(${(pt.x / 100).toFixed(4)}, ${(pt.y / 100).toFixed(4)}, ${col(colors[pt.c])}),`)
    }
    lines.push('  ];', '')
  }
  lines.push('}', '')
  return lines.join('\n')
}
