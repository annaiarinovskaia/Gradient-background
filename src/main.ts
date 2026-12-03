import './style.css'
import { MeshRenderer, effectivePosition, type RGB } from './mesh/mesh'
import { GALVANY_PALETTE, defaultProject, galvanyLayout, getImage, handoffDart, handoffJson, loadProject, putImage, randomLayout, sanitize, saveProject, tonedPalette, uid, type Project, type Screen } from './project'
import { hexToRgb, labToRgb, lerp, rgbToLab, type Lab } from './color'
import { CURVES, cssCurve, curveFn, type CurveId } from './easing'
import { cutOut, detectBackground } from './cutout'
import { STATES, STATE_KEYS, applyState, type ViewState } from './states'
import { GALVANY_ROLES, LEVELS, ROLE_LABELS, TOPICS, checkScreen, countAccents, emptinessMap, rationale, suggestLayout, type ColorRole, type Level, type Topic } from './rules'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

// ---- state --------------------------------------------------------------------------

let project: Project = loadProject()
let current = 0
let selectedPoint: number | null = null
let mode: 'edit' | 'preview' = 'edit'
const systemReduced = matchMedia('(prefers-reduced-motion: reduce)')
let simulateReduced = false
const imageUrls = new Map<string, string>()
const imageBlobs = new Map<string, Blob>()
/** Cut-out versions of the screen images, keyed by the settings they were made with */
const cutouts = new Map<string, { sig: string; url: string }>()

const screen = () => project.screens[current]
const reducedMotion = () => simulateReduced || systemReduced.matches

let saveTimer = 0
function commit() {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => saveProject(project), 150)
}

// ---- rendering ----------------------------------------------------------------------

/** What is drawn: 16 points with colours in OKLab (so morphs blend perceptually) */
type Frame = { x: number; y: number; lab: Lab }[]

const PHONE_W = 390
const PHONE_H = 844
const gl = $<HTMLCanvasElement>('gl')
const glFade = $<HTMLCanvasElement>('glFade')
for (const c of [gl, glFade]) {
  c.width = Math.round(PHONE_W * Math.min(devicePixelRatio, 2))
  c.height = Math.round(PHONE_H * Math.min(devicePixelRatio, 2))
}
const base = new MeshRenderer(gl, { onRestore: () => draw(base, shown) })
const fade = new MeshRenderer(glFade)

function frameFor(s: Screen): Frame {
  const colors = tonedPalette(project)
  return s.points.map((p, i) => {
    const [x, y] = effectivePosition(i, p.x, p.y, true)
    return { x, y, lab: rgbToLab(hexToRgb(colors[p.c] ?? colors[0])) }
  })
}

function draw(r: MeshRenderer, f: Frame) {
  r.render({
    points: f.map((p) => ({ x: p.x, y: p.y, color: labToRgb(p.lab) as RGB })),
    lockBorder: true,
    grain: project.grain,
    seed: 7,
  })
}

let viewState: ViewState = 'normal'
/** What the phone should show now: the current screen with the state on top */
const view = () => applyState(frameFor(screen()), project, viewState)

let shown: Frame = frameFor(screen())
let raf = 0
let fadeTimer = 0

function stopMotion() {
  cancelAnimationFrame(raf)
  clearTimeout(fadeTimer)
  glFade.style.transition = 'none'
  glFade.style.opacity = '0'
}

/** Show a frame immediately (editing, tone changes) */
function snap(f: Frame) {
  stopMotion()
  shown = f
  draw(base, shown)
}

/**
 * Morph from whatever is on screen now to the target. A new call mid-morph
 * retargets from the current in-between frame, so rapid taps never jump.
 */
function morphTo(to: Frame, opts: { duration?: number; curve?: CurveId } = {}) {
  const duration = opts.duration ?? project.transition.duration
  const curve = opts.curve ?? project.transition.curve
  if (duration === 0) return snap(to)
  if (reducedMotion()) return crossfadeTo(to)
  stopMotion()
  const from = shown
  const ease = curveFn(curve)
  const start = performance.now()
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / duration)
    const e = ease(t)
    shown = from.map((a, i) => {
      const b = to[i]
      return { x: lerp(a.x, b.x, e), y: lerp(a.y, b.y, e), lab: [lerp(a.lab[0], b.lab[0], e), lerp(a.lab[1], b.lab[1], e), lerp(a.lab[2], b.lab[2], e)] as Lab }
    })
    draw(base, shown)
    if (t < 1) raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
}

/** Reduced motion: nothing moves, the new gradient fades in over the old one (200 ms) */
const CROSSFADE_MS = 200
function crossfadeTo(to: Frame) {
  stopMotion()
  draw(fade, to)
  void glFade.offsetWidth
  glFade.style.transition = `opacity ${CROSSFADE_MS}ms ease`
  glFade.style.opacity = '1'
  fadeTimer = window.setTimeout(() => {
    shown = to
    draw(base, shown)
    glFade.style.transition = 'none'
    glFade.style.opacity = '0'
  }, CROSSFADE_MS + 20)
}

// ---- screen image overlay -------------------------------------------------------------

const shots = [$<HTMLImageElement>('shotA'), $<HTMLImageElement>('shotB')]
let front = 0

function applyOverlayStyle() {
  const phone = $('phone')
  phone.style.setProperty('--ui-opacity', String(project.overlay.opacity))
  phone.style.setProperty('--ui-blend', project.overlay.mode === 'multiply' ? 'multiply' : 'normal')
  phone.classList.toggle('hideUi', !project.overlay.show)
}

/** Screen UI swaps with a short fade so the eye stays on the gradient morph */
function displayUrl(s: Screen) {
  const raw = imageUrls.get(s.id) ?? ''
  if (!raw || project.overlay.mode !== 'cutout' || !s.bgKey) return raw
  const cut = cutouts.get(s.id)
  return cut?.sig === cutSig(s) ? cut.url : raw
}

const cutSig = (s: Screen) => `${s.bgKey}|${project.overlay.tolerance}`

/** Makes (or reuses) the cut-out image of a screen; shows it if that screen is on screen */
async function refreshCutout(s: Screen) {
  const blob = imageBlobs.get(s.id)
  if (!blob || !s.bgKey || project.overlay.mode !== 'cutout') return
  const sig = cutSig(s)
  if (cutouts.get(s.id)?.sig === sig) return
  const out = await cutOut(blob, s.bgKey, project.overlay.tolerance)
  if (cutSig(s) !== sig || imageBlobs.get(s.id) !== blob) return // settings changed meanwhile
  const old = cutouts.get(s.id)
  if (old) URL.revokeObjectURL(old.url)
  cutouts.set(s.id, { sig, url: URL.createObjectURL(out) })
  if (screen() === s) showImage(false)
}

let cutTimer = 0
function refreshAllCutouts() {
  clearTimeout(cutTimer)
  cutTimer = window.setTimeout(() => {
    for (const s of [screen(), ...project.screens.filter((x) => x !== screen())]) void refreshCutout(s)
  }, 120)
}

function showImage(animate: boolean) {
  const url = displayUrl(screen())
  const prev = shots[front]
  const next = shots[1 - front]
  front = 1 - front
  $('empty').hidden = !!url || mode === 'preview'
  next.style.zIndex = '3'
  prev.style.zIndex = '2'
  const ms = reducedMotion() ? CROSSFADE_MS : Math.min(250, project.transition.duration)
  if (!url) {
    next.hidden = true
    next.removeAttribute('src')
    prev.style.transition = animate ? `opacity ${ms}ms ease` : 'none'
    prev.style.opacity = '0'
    return
  }
  next.src = url
  next.hidden = false
  next.style.transition = 'none'
  next.style.opacity = animate ? '0' : '1'
  if (!animate) prev.style.opacity = '0'
  void next.offsetWidth
  next.style.transition = `opacity ${ms}ms ${cssCurve('out')}`
  next.style.opacity = '1'
  window.setTimeout(() => {
    if (shots[front] === next) prev.style.opacity = '0'
  }, animate ? ms : 0)
}

async function setImage(id: string, file: Blob | null) {
  const old = imageUrls.get(id)
  if (old) URL.revokeObjectURL(old)
  imageUrls.delete(id)
  imageBlobs.delete(id)
  const cut = cutouts.get(id)
  if (cut) URL.revokeObjectURL(cut.url)
  cutouts.delete(id)
  const s = project.screens.find((x) => x.id === id)
  if (file) {
    imageUrls.set(id, URL.createObjectURL(file))
    imageBlobs.set(id, file)
    if (s) s.bgKey = (await detectBackground(file)) ?? undefined
  }
  if (s) s.hasImage = !!file
  await putImage(id, file)
  commit()
  if (s && file) await refreshCutout(s)
}

// ---- navigation ------------------------------------------------------------------------

function goTo(index: number) {
  const n = project.screens.length
  const i = ((index % n) + n) % n
  if (i === current) return
  current = i
  selectedPoint = null
  viewState = 'normal'
  morphTo(view())
  showImage(true)
  renderUi()
}

// ---- handles (edit mode) ---------------------------------------------------------------

const handles = $('handles')

function renderHandles() {
  closePopover()
  handles.innerHTML = ''
  if (mode !== 'edit') return
  const colors = tonedPalette(project)
  screen().points.forEach((p, i) => {
    const [x, y] = effectivePosition(i, p.x, p.y, true)
    const h = document.createElement('button')
    h.className = 'handle' + (i === selectedPoint ? ' sel' : '')
    h.style.left = x + '%'
    h.style.top = y + '%'
    h.style.background = colors[p.c]
    h.setAttribute('aria-label', `Point ${i + 1}`)
    h.addEventListener('pointerdown', (e) => startDrag(e, i))
    h.addEventListener('keydown', (e) => nudge(e, i))
    handles.appendChild(h)
  })
}

/** Selection changes without rebuilding the handles (a rebuild would kill an active drag) */
function selectPoint(index: number | null) {
  selectedPoint = index
  handles.querySelectorAll('.handle').forEach((h, i) => h.classList.toggle('sel', i === index))
  renderPointColors()
}

function startDrag(e: PointerEvent, index: number) {
  if (e.button !== 0) return
  e.preventDefault()
  closePopover()
  selectPoint(index)
  const rect = handles.getBoundingClientRect()
  const target = e.currentTarget as HTMLElement
  target.focus({ preventScroll: true })
  target.setPointerCapture(e.pointerId)
  const sx = e.clientX
  const sy = e.clientY
  let dragging = false
  const move = (ev: PointerEvent) => {
    // A few pixels of slack, so a click doesn't nudge the point
    if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return
    dragging = true
    target.classList.add('dragging')
    const p = screen().points[index]
    const [x, y] = effectivePosition(
      index,
      ((ev.clientX - rect.left) / rect.width) * 100,
      ((ev.clientY - rect.top) / rect.height) * 100,
      true,
    )
    p.x = Math.round(x * 100) / 100
    p.y = Math.round(y * 100) / 100
    target.style.left = x + '%'
    target.style.top = y + '%'
    snap(view())
  }
  const up = () => {
    target.removeEventListener('pointermove', move)
    target.removeEventListener('pointerup', up)
    target.removeEventListener('pointercancel', up)
    target.classList.remove('dragging')
    if (dragging) {
      commit()
      renderScreens()
      renderLogic()
    } else {
      openPopover(index)
    }
  }
  target.addEventListener('pointermove', move)
  target.addEventListener('pointerup', up)
  target.addEventListener('pointercancel', up)
}

/** Arrow keys move the focused point (Shift = 5 % steps); Enter/Space opens its colours */
function nudge(e: KeyboardEvent, index: number) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    selectPoint(index)
    openPopover(index)
    return
  }
  const d = e.shiftKey ? 5 : 1
  const delta: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }
  const m = delta[e.key]
  if (!m) return
  e.preventDefault()
  e.stopPropagation()
  selectPoint(index)
  const p = screen().points[index]
  const [x, y] = effectivePosition(index, p.x + m[0], p.y + m[1], true)
  p.x = x
  p.y = y
  const h = e.currentTarget as HTMLElement
  h.style.left = x + '%'
  h.style.top = y + '%'
  snap(view())
  commit()
}

// ---- colour popover: click a point, pick its colour --------------------------------------

let popover: HTMLDivElement | null = null

function closePopover() {
  popover?.remove()
  popover = null
}

function setPointColor(index: number, c: number) {
  screen().points[index].c = c
  const h = handles.children[index] as HTMLElement | undefined
  if (h) h.style.background = tonedPalette(project)[c]
  snap(view())
  commit()
  renderScreens()
  renderPointColors()
}

function openPopover(index: number) {
  closePopover()
  const p = screen().points[index]
  const [x, y] = effectivePosition(index, p.x, p.y, true)
  const box = document.createElement('div')
  box.className = 'color-popover'
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', `Colour for point ${index + 1}`)
  box.style.left = `${Math.min(Math.max(x, 20), 80)}%`
  box.style.top = `${y}%`
  box.dataset.placement = y < 22 ? 'below' : 'above'
  tonedPalette(project).forEach((color, c) => {
    const b = document.createElement('button')
    b.className = 'pop-swatch'
    b.style.background = color
    b.title = (c === 0 ? 'Base · ' : '') + color.toUpperCase()
    b.setAttribute('aria-pressed', String(p.c === c))
    b.addEventListener('click', () => {
      setPointColor(index, c)
      closePopover()
    })
    box.appendChild(b)
  })
  // New colour: added to the shared palette, then used for this point
  const add = document.createElement('label')
  add.className = 'pop-swatch pop-add'
  add.title = 'Add a new colour to the palette'
  add.textContent = '+'
  const input = document.createElement('input')
  input.type = 'color'
  input.value = tonedPalette(project)[p.c]
  input.hidden = true
  let added = -1
  input.addEventListener('input', () => {
    if (added < 0) {
      if (project.palette.length >= 12) return
      project.palette.push(input.value)
      project.roles.push('amber')
      added = project.palette.length - 1
    } else {
      project.palette[added] = input.value
    }
    setPointColor(index, added)
    renderPalette()
    renderTone()
  })
  input.addEventListener('change', () => closePopover())
  add.appendChild(input)
  if (project.palette.length < 12) box.appendChild(add)
  handles.appendChild(box)
  popover = box
  ;(box.querySelector('[aria-pressed="true"]') as HTMLElement | null)?.focus()
}

document.addEventListener('pointerdown', (e) => {
  if (popover && !popover.contains(e.target as Node) && !(e.target as HTMLElement).classList.contains('handle')) closePopover()
})

// ---- panels ----------------------------------------------------------------------------

function renderScreens() {
  const list = $('screens')
  list.innerHTML = ''
  const colors = tonedPalette(project)
  project.screens.forEach((s, i) => {
    const li = document.createElement('li')
    li.className = i === current ? 'on' : ''
    const thumb = document.createElement('span')
    thumb.className = 'thumb'
    // A rough CSS stand-in for the mesh, just for the list
    const blobs = s.points
      .filter((p) => p.c !== 0)
      .map((p) => `radial-gradient(circle at ${p.x}% ${p.y}%, ${colors[p.c]} 0, transparent 55%)`)
    thumb.style.background = [...blobs, colors[0]].join(',')
    const name = document.createElement('span')
    name.className = 'name'
    name.textContent = s.name
    name.title = 'Click to rename'
    name.addEventListener('click', (e) => {
      // Clicking the name of the selected screen renames it; other names select first
      if (i !== current) return
      e.stopPropagation()
      startRename(i)
    })
    name.addEventListener('dblclick', (e) => {
      e.stopPropagation()
      startRename(i)
    })
    const tools = document.createElement('span')
    tools.className = 'tools'
    const mk = (label: string, title: string, fn: () => void, disabled = false) => {
      const b = document.createElement('button')
      b.textContent = label
      b.title = title
      b.disabled = disabled
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        fn()
      })
      tools.appendChild(b)
    }
    mk('↑', 'Move up', () => moveScreen(i, -1), i === 0)
    mk('↓', 'Move down', () => moveScreen(i, 1), i === project.screens.length - 1)
    mk('⧉', 'Duplicate', () => duplicateScreen(i))
    mk('×', 'Delete', () => deleteScreen(i), project.screens.length === 1)
    const label = document.createElement('span')
    label.className = 'label'
    label.append(name)
    if (s.topic && s.level) {
      const meta = document.createElement('span')
      meta.className = 'meta' + (checkScreen(s.points, project.roles, s.topic, s.level).length ? ' warn' : '')
      meta.textContent = `${TOPICS[s.topic].label} · ${LEVELS[s.level].label}`
      label.append(meta)
    }
    li.append(thumb, label, tools)
    li.addEventListener('click', () => goTo(i))
    list.appendChild(li)
  })
}

/** Inline rename in the screens list: Enter or click away saves, Esc cancels */
function startRename(i: number) {
  if (i !== current) goTo(i)
  const li = $('screens').children[i] as HTMLElement | undefined
  const label = li?.querySelector('.name') as HTMLElement | null
  if (!li || !label) return
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'rename'
  input.value = project.screens[i].name
  input.setAttribute('aria-label', 'Screen name')
  label.replaceWith(input)
  input.focus()
  input.select()
  let done = false
  const finish = (save: boolean) => {
    if (done) return
    done = true
    const value = input.value.trim()
    if (save && value) {
      project.screens[i].name = value.slice(0, 60)
      commit()
    }
    renderUi(false)
  }
  input.addEventListener('click', (e) => e.stopPropagation())
  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') finish(true)
    if (e.key === 'Escape') finish(false)
  })
  input.addEventListener('blur', () => finish(true))
}

function moveScreen(i: number, d: number) {
  const s = project.screens.splice(i, 1)[0]
  project.screens.splice(i + d, 0, s)
  if (current === i) current = i + d
  else if (current === i + d) current = i
  commit()
  renderUi()
}

function duplicateScreen(i: number) {
  const src = project.screens[i]
  const copy: Screen = { ...src, id: uid(), name: src.name + ' copy', points: src.points.map((p) => ({ ...p })) }
  project.screens.splice(i + 1, 0, copy)
  const url = imageUrls.get(src.id)
  if (url) getImage(src.id).then((b) => b && setImage(copy.id, b))
  commit()
  goTo(i + 1)
}

function deleteScreen(i: number) {
  if (!confirm(`Delete “${project.screens[i].name}”?`)) return
  const [s] = project.screens.splice(i, 1)
  void setImage(s.id, null)
  if (current >= project.screens.length) current = project.screens.length - 1
  else if (current > i) current--
  snap(view())
  showImage(false)
  commit()
  renderUi()
}

function renderPalette() {
  const wrap = $('palette')
  wrap.innerHTML = ''
  project.palette.forEach((hex, i) => {
    const sw = document.createElement('div')
    sw.className = 'swatch'
    const input = document.createElement('input')
    input.type = 'color'
    input.value = hex
    input.title = i === 0 ? 'Base colour (fills most of each gradient)' : `Accent ${i}`
    input.addEventListener('input', () => {
      project.palette[i] = input.value
      paletteChanged()
    })
    sw.appendChild(input)
    const role = document.createElement('select')
    role.className = 'role'
    role.title = 'What this colour stands for'
    role.innerHTML = (Object.keys(ROLE_LABELS) as ColorRole[])
      .map((r) => `<option value="${r}">${ROLE_LABELS[r]}</option>`)
      .join('')
    role.value = project.roles[i] ?? 'amber'
    role.disabled = i === 0
    role.addEventListener('change', () => {
      project.roles[i] = role.value as ColorRole
      commit()
      renderLogic()
      renderScreens()
    })
    sw.appendChild(role)
    if (i !== 0) {
      const x = document.createElement('button')
      x.className = 'x'
      x.textContent = '×'
      x.title = 'Remove colour'
      x.addEventListener('click', () => removeColor(i))
      sw.appendChild(x)
    }
    wrap.appendChild(sw)
  })
}

function removeColor(i: number) {
  project.palette.splice(i, 1)
  project.roles.splice(i, 1)
  for (const s of project.screens) for (const p of s.points) p.c = p.c === i ? 0 : p.c > i ? p.c - 1 : p.c
  renderPalette()
  paletteChanged()
}

/** Palette or tone changed: every screen updates, the current one redraws in place */
function paletteChanged() {
  snap(view())
  commit()
  renderUi(false)
}

function renderTone() {
  const t = project.tone
  const set = (id: string, v: number, fmt: (v: number) => string) => {
    const input = $<HTMLInputElement>(id)
    input.value = String(v)
    ;(input.nextElementSibling as HTMLOutputElement).textContent = fmt(v)
  }
  set('toneWhite', t.white, (v) => `${v}%`)
  const prev = $('tonedPreview')
  prev.innerHTML = ''
  tonedPalette(project).forEach((c) => {
    const s = document.createElement('span')
    s.style.background = c
    s.title = c
    prev.appendChild(s)
  })
}

/** Topic, level, the reason in words, and what breaks the rules */
function renderLogic() {
  const s = screen()
  $<HTMLSelectElement>('topic').value = s.topic ?? ''
  $<HTMLSelectElement>('level').value = s.level ?? ''
  $('why').textContent = s.topic && s.level
    ? rationale(s.topic, s.level)
    : 'Pick a topic and a level: they decide which colours this screen uses and how much colour it gets.'
  const issues = checkScreen(s.points, project.roles, s.topic, s.level)
  const list = $('issues')
  list.innerHTML = ''
  if (s.topic && s.level && !issues.length) {
    const ok = document.createElement('li')
    ok.className = 'ok'
    ok.textContent = `Follows the logic (${countAccents(s.points, project.roles)} of ${LEVELS[s.level].max} accent points).`
    list.appendChild(ok)
  }
  for (const text of issues) {
    const li = document.createElement('li')
    li.textContent = text
    list.appendChild(li)
  }
  $<HTMLButtonElement>('suggest').disabled = !s.topic || !s.level
}

function renderPointColors() {
  renderLogic()
  const wrap = $('pointColors')
  wrap.innerHTML = ''
  const colors = tonedPalette(project)
  const p = selectedPoint !== null ? screen().points[selectedPoint] : null
  $('pointHint').textContent = p ? `Point ${selectedPoint! + 1} selected. Pick its colour:` : 'Click a point on the phone to select it.'
  colors.forEach((c, i) => {
    const b = document.createElement('button')
    b.className = 'chip' + (p && p.c === i ? ' on' : '')
    b.style.background = c
    b.disabled = !p
    b.title = i === 0 ? 'Base' : `Accent ${i}`
    b.addEventListener('click', () => {
      if (!p || selectedPoint === null) return
      setPointColor(selectedPoint, i)
    })
    wrap.appendChild(b)
  })
}

function renderChips() {
  const wrap = $('chips')
  wrap.innerHTML = ''
  project.screens.forEach((s, i) => {
    const b = document.createElement('button')
    b.textContent = s.name
    b.className = i === current ? 'on' : ''
    b.addEventListener('click', () => goTo(i))
    wrap.appendChild(b)
  })
}

function renderUi(full = true) {
  renderScreens()
  renderHandles()
  renderPointColors()
  renderChips()
  renderTone()
  if (full) renderPalette()
  const s = screen()
  const name = $<HTMLInputElement>('screenName')
  if (document.activeElement !== name) name.value = s.name
  $('screenLabel').textContent = `${current + 1} / ${project.screens.length} · ${s.name}`
  const copy = $<HTMLSelectElement>('copyFrom')
  copy.innerHTML = project.screens
    .map((x, i) => (i === current ? '' : `<option value="${i}">${x.name.replace(/</g, '&lt;')}</option>`))
    .join('')
  $<HTMLButtonElement>('copyBtn').disabled = project.screens.length < 2
  for (const b of document.querySelectorAll<HTMLButtonElement>('#stateBar button')) b.classList.toggle('on', b.dataset.state === viewState)
  $('modeEdit').classList.toggle('on', mode === 'edit')
  $('modePreview').classList.toggle('on', mode === 'preview')
  document.body.classList.toggle('preview', mode === 'preview')
  $('empty').hidden = imageUrls.has(s.id) || mode === 'preview'
  renderSettings()
}

function renderSettings() {
  const o = project.overlay
  $<HTMLInputElement>('showUi').checked = o.show
  $<HTMLSelectElement>('overlayMode').value = o.mode
  $('cutoutControls').hidden = o.mode !== 'cutout'
  const key = screen().bgKey
  $<HTMLInputElement>('bgKey').value = key ?? '#ffffff'
  const tol = $<HTMLInputElement>('tolerance')
  tol.value = String(o.tolerance)
  ;(tol.nextElementSibling as HTMLOutputElement).textContent = String(o.tolerance)
  const op = $<HTMLInputElement>('uiOpacity')
  op.value = String(o.opacity)
  ;(op.nextElementSibling as HTMLOutputElement).textContent = Math.round(o.opacity * 100) + '%'
  const d = $<HTMLInputElement>('duration')
  d.value = String(project.transition.duration)
  ;(d.nextElementSibling as HTMLOutputElement).textContent = project.transition.duration + ' ms'
  $<HTMLSelectElement>('curve').value = project.transition.curve
  const g = $<HTMLInputElement>('grain')
  g.value = String(project.grain)
  ;(g.nextElementSibling as HTMLOutputElement).textContent = String(project.grain)
  $<HTMLInputElement>('reduced').checked = simulateReduced
  const si = $<HTMLInputElement>('stateIntensity')
  si.value = String(project.states.intensity)
  ;(si.nextElementSibling as HTMLOutputElement).textContent = project.states.intensity + '%'
  const sin = $<HTMLInputElement>('stateIn')
  sin.value = String(project.states.inMs)
  ;(sin.nextElementSibling as HTMLOutputElement).textContent = project.states.inMs + ' ms'
  const sout = $<HTMLInputElement>('stateOut')
  sout.value = String(project.states.outMs)
  ;(sout.nextElementSibling as HTMLOutputElement).textContent = project.states.outMs + ' ms'
  applyOverlayStyle()
}

// ---- wiring ----------------------------------------------------------------------------

$<HTMLSelectElement>('curve').innerHTML = (Object.keys(CURVES) as CurveId[])
  .map((id) => `<option value="${id}">${CURVES[id].label}</option>`)
  .join('')

const onInput = (id: string, fn: (el: HTMLInputElement) => void) =>
  $<HTMLInputElement>(id).addEventListener('input', (e) => fn(e.currentTarget as HTMLInputElement))

onInput('toneWhite', (el) => ((project.tone.white = +el.value), paletteChanged()))

$('addColor').addEventListener('click', () => {
  if (project.palette.length >= 12) return
  project.palette.push('#7aa7ff')
  project.roles.push('amber')
  renderPalette()
  paletteChanged()
})
$('resetPalette').addEventListener('click', () => {
  project.palette = [...GALVANY_PALETTE]
  project.roles = [...GALVANY_ROLES]
  for (const s of project.screens) for (const p of s.points) p.c = Math.min(p.c, project.palette.length - 1)
  renderPalette()
  paletteChanged()
})

$<HTMLSelectElement>('topic').innerHTML =
  '<option value="">Choose…</option>' +
  (Object.keys(TOPICS) as Topic[]).map((t) => `<option value="${t}">${TOPICS[t].label}</option>`).join('')
$<HTMLSelectElement>('level').innerHTML =
  '<option value="">Choose…</option>' +
  (Object.keys(LEVELS) as Level[]).map((l) => `<option value="${l}">${LEVELS[l].label}</option>`).join('')
$<HTMLSelectElement>('topic').addEventListener('change', (e) => {
  screen().topic = ((e.currentTarget as HTMLSelectElement).value || undefined) as Topic | undefined
  commit()
  renderLogic()
  renderScreens()
})
$<HTMLSelectElement>('level').addEventListener('change', (e) => {
  screen().level = ((e.currentTarget as HTMLSelectElement).value || undefined) as Level | undefined
  commit()
  renderLogic()
  renderScreens()
})
$('suggest').addEventListener('click', async () => {
  const s = screen()
  if (!s.topic || !s.level) return
  const blob = imageBlobs.get(s.id)
  const map = blob && s.bgKey ? await emptinessMap(blob, s.bgKey) : null
  s.points = suggestLayout(s.topic, s.level, project.roles, map)
  selectedPoint = null
  morphTo(view())
  commit()
  renderUi(false)
})

onInput('screenName', (el) => {
  screen().name = el.value || 'Untitled'
  commit()
  renderUi(false)
})
$('randomize').addEventListener('click', () => {
  const s = screen()
  s.seed = Math.floor(Math.random() * 1e6)
  s.points = randomLayout(project.palette.length, s.seed)
  selectedPoint = null
  morphTo(view())
  commit()
  renderUi(false)
})
$('brandLayout').addEventListener('click', () => {
  screen().points = galvanyLayout().map((p) => ({ ...p, c: Math.min(p.c, project.palette.length - 1) }))
  morphTo(view())
  commit()
  renderUi(false)
})
$('copyBtn').addEventListener('click', () => {
  const from = project.screens[+$<HTMLSelectElement>('copyFrom').value]
  if (!from) return
  screen().points = from.points.map((p) => ({ ...p }))
  morphTo(view())
  commit()
  renderUi(false)
})

$<HTMLInputElement>('showUi').addEventListener('change', (e) => {
  project.overlay.show = (e.currentTarget as HTMLInputElement).checked
  commit()
  renderSettings()
})
$<HTMLSelectElement>('overlayMode').addEventListener('change', (e) => {
  project.overlay.mode = (e.currentTarget as HTMLSelectElement).value as Project['overlay']['mode']
  commit()
  renderSettings()
  showImage(false)
  refreshAllCutouts()
})
onInput('bgKey', (el) => {
  screen().bgKey = el.value
  commit()
  void refreshCutout(screen())
})
$('detectBg').addEventListener('click', async () => {
  const blob = imageBlobs.get(screen().id)
  if (!blob) return
  screen().bgKey = (await detectBackground(blob)) ?? undefined
  commit()
  renderSettings()
  void refreshCutout(screen())
})
onInput('tolerance', (el) => {
  project.overlay.tolerance = +el.value
  commit()
  renderSettings()
  refreshAllCutouts()
})
onInput('uiOpacity', (el) => ((project.overlay.opacity = +el.value), commit(), renderSettings()))
onInput('duration', (el) => ((project.transition.duration = +el.value), commit(), renderSettings()))
$<HTMLSelectElement>('curve').addEventListener('change', (e) => {
  project.transition.curve = (e.currentTarget as HTMLSelectElement).value as CurveId
  commit()
})
/** States: enter fast and decelerating, leave a bit slower */
function setState(next: ViewState) {
  if (next === viewState) return
  const leaving = next === 'normal'
  viewState = next
  morphTo(view(), leaving ? { duration: project.states.outMs, curve: 'inOut' } : { duration: project.states.inMs, curve: 'out' })
  renderUi(false)
}
const stateBar = $('stateBar')
stateBar.innerHTML = (['normal', ...STATE_KEYS] as ViewState[])
  .map((k) => `<button data-state="${k}">${k === 'normal' ? 'Normal' : STATES[k].label}</button>`)
  .join('')
stateBar.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button')
  if (b?.dataset.state) setState(b.dataset.state as ViewState)
})
onInput('stateIntensity', (el) => ((project.states.intensity = +el.value), commit(), renderSettings(), snap(view())))
onInput('stateIn', (el) => ((project.states.inMs = +el.value), commit(), renderSettings()))
onInput('stateOut', (el) => ((project.states.outMs = +el.value), commit(), renderSettings()))

onInput('grain', (el) => ((project.grain = +el.value), commit(), renderSettings(), snap(view())))
$<HTMLInputElement>('reduced').addEventListener('change', (e) => (simulateReduced = (e.currentTarget as HTMLInputElement).checked))

$<HTMLInputElement>('setImage').addEventListener('change', async (e) => {
  const file = (e.currentTarget as HTMLInputElement).files?.[0]
  if (file) await setImage(screen().id, file)
  ;(e.currentTarget as HTMLInputElement).value = ''
  showImage(false)
  renderUi(false)
})
$('removeImage').addEventListener('click', async () => {
  await setImage(screen().id, null)
  showImage(false)
  renderUi(false)
})

async function importImages(files: FileList | File[]) {
  const list = [...files].filter((f) => f.type.startsWith('image/'))
  if (!list.length) return
  const first = project.screens.length
  for (const f of list) {
    const seed = Math.floor(Math.random() * 1e6)
    const s: Screen = {
      id: uid(),
      name: f.name.replace(/\.[^.]+$/, ''),
      seed,
      points: randomLayout(project.palette.length, seed),
      hasImage: false,
    }
    project.screens.push(s)
    await setImage(s.id, f)
  }
  commit()
  goTo(first)
  showImage(false)
}

$<HTMLInputElement>('importImages').addEventListener('change', async (e) => {
  const input = e.currentTarget as HTMLInputElement
  if (input.files) await importImages(input.files)
  input.value = ''
})

const dropZone = (el: HTMLElement, onFiles: (f: File[]) => void) => {
  el.addEventListener('dragover', (e) => {
    e.preventDefault()
    el.classList.add('drop')
  })
  el.addEventListener('dragleave', () => el.classList.remove('drop'))
  el.addEventListener('drop', (e) => {
    e.preventDefault()
    el.classList.remove('drop')
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
    if (files.length) onFiles(files)
  })
}
dropZone(document.querySelector('.panel.left') as HTMLElement, (f) => void importImages(f))
dropZone($('phone'), async (f) => {
  await setImage(screen().id, f[0])
  showImage(false)
  renderUi(false)
})

$('addScreen').addEventListener('click', () => {
  const seed = Math.floor(Math.random() * 1e6)
  project.screens.push({ id: uid(), name: `Screen ${project.screens.length + 1}`, seed, points: randomLayout(project.palette.length, seed), hasImage: false })
  commit()
  goTo(project.screens.length - 1)
})

function setMode(m: typeof mode) {
  mode = m
  selectedPoint = null
  renderUi(false)
}
$('modeEdit').addEventListener('click', () => setMode('edit'))
$('modePreview').addEventListener('click', () => setMode('preview'))
$('prev').addEventListener('click', () => goTo(current - 1))
$('next').addEventListener('click', () => goTo(current + 1))
$('phone').addEventListener('click', (e) => {
  if (mode !== 'preview') return
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  goTo(e.clientX - r.left < r.width / 3 ? current - 1 : current + 1)
})
document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
  if (e.key === 'ArrowRight') goTo(current + 1)
  if (e.key === 'ArrowLeft') goTo(current - 1)
  if (e.key === 'p') setMode(mode === 'edit' ? 'preview' : 'edit')
  if (e.key === 'Escape') (popover ? closePopover() : selectPoint(null))
})

// ---- export / import -------------------------------------------------------------------

function download(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

$('exportJson').addEventListener('click', () => download(handoffJson(project), 'screen-gradients.json', 'application/json'))
$('exportDart').addEventListener('click', () => download(handoffDart(project), 'screen_gradients.dart', 'text/plain'))
$('saveProject').addEventListener('click', () =>
  download(JSON.stringify({ app: 'screen-gradients', project }, null, 2), 'screen-gradients-project.json', 'application/json'),
)
$<HTMLInputElement>('loadProject').addEventListener('change', async (e) => {
  const input = e.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const data = JSON.parse(await file.text())
    const p = sanitize(data.project ?? data)
    if (!p) throw new Error()
    project = p
    current = 0
    for (const s of project.screens) s.hasImage = s.hasImage && imageUrls.has(s.id)
    commit()
    snap(view())
    showImage(false)
    renderSettings()
    renderUi()
  } catch {
    alert('That file is not a screen-gradients project.')
  }
})

// ---- fit the phone to the stage ------------------------------------------------------------

function fit() {
  const wrap = $('phoneWrap')
  const scale = Math.min(1, (wrap.clientHeight - 32) / PHONE_H, (wrap.clientWidth - 48) / PHONE_W)
  $('phone').style.transform = `scale(${scale})`
  wrap.style.setProperty('--scaled-w', PHONE_W * scale + 'px')
  wrap.style.setProperty('--scaled-h', PHONE_H * scale + 'px')
}
new ResizeObserver(fit).observe($('phoneWrap'))

// ---- boot ----------------------------------------------------------------------------------

async function boot() {
  for (const s of project.screens) {
    if (!s.hasImage) continue
    const blob = await getImage(s.id)
    if (blob) {
      imageUrls.set(s.id, URL.createObjectURL(blob))
      imageBlobs.set(s.id, blob)
      if (!s.bgKey) s.bgKey = (await detectBackground(blob)) ?? undefined
    } else s.hasImage = false
  }
  draw(base, shown)
  renderSettings()
  renderUi()
  showImage(false)
  fit()
  refreshAllCutouts()
}
void boot()
addEventListener('pagehide', () => saveProject(project))

// Keep the default helper referenced for a quick reset from the console
;(window as unknown as { resetProject: () => void }).resetProject = () => {
  project = defaultProject()
  saveProject(project)
  location.reload()
}
