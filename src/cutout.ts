/**
 * Cuts the screen's own background colour out of a flat screen export, so the
 * UI (cards, text, buttons) stays solid and the gradient shows only where the
 * screen background was.
 */

const MAX_WIDTH = 1170 // 3x of a 390 pt phone; larger exports are scaled down

async function toCanvas(blob: Blob) {
  const bitmap = await createImageBitmap(blob)
  const scale = Math.min(1, MAX_WIDTH / bitmap.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return { canvas, ctx }
}

const hex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')

/**
 * The screen background: the most common colour along the left and right edges,
 * skipping the top and bottom 15 % (status bar, tab bar). Null if the image is
 * already transparent there.
 */
export async function detectBackground(blob: Blob): Promise<string | null> {
  const { canvas, ctx } = await toCanvas(blob)
  const { width, height } = canvas
  const data = ctx.getImageData(0, 0, width, height).data
  const counts = new Map<string, number>()
  let transparent = 0
  const xs = [1, 3, width - 2, width - 4]
  for (let y = Math.floor(height * 0.15); y < height * 0.85; y += 2) {
    for (const x of xs) {
      const i = (y * width + x) * 4
      if (data[i + 3] < 250) {
        transparent++
        continue
      }
      const key = hex(data[i], data[i + 1], data[i + 2])
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  let best: string | null = null
  let max = transparent
  for (const [k, n] of counts) if (n > max) ((best = k), (max = n))
  return best
}

/**
 * Makes pixels close to the key colour transparent. Within the soft band the
 * key colour is "un-mixed" out of the pixel, so antialiased text edges don't
 * keep a halo of the old background.
 */
export async function cutOut(blob: Blob, keyHex: string, tolerance: number): Promise<Blob> {
  const { canvas, ctx } = await toCanvas(blob)
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  const kr = parseInt(keyHex.slice(1, 3), 16)
  const kg = parseInt(keyHex.slice(3, 5), 16)
  const kb = parseInt(keyHex.slice(5, 7), 16)
  const inner = tolerance // fully transparent below this distance
  // Narrow soft band: white cards on a light-grey screen differ by only ~18 steps and must stay solid
  const outer = tolerance + 8 // fully opaque above this one
  for (let i = 0; i < d.length; i += 4) {
    const dist = Math.hypot(d[i] - kr, d[i + 1] - kg, d[i + 2] - kb)
    if (dist >= outer) continue
    const a = dist <= inner ? 0 : (dist - inner) / (outer - inner)
    if (a > 0) {
      d[i] = Math.min(255, Math.max(0, (d[i] - kr * (1 - a)) / a))
      d[i + 1] = Math.min(255, Math.max(0, (d[i + 1] - kg * (1 - a)) / a))
      d[i + 2] = Math.min(255, Math.max(0, (d[i + 2] - kb * (1 - a)) / a))
    }
    d[i + 3] = Math.round(d[i + 3] * a)
  }
  ctx.putImageData(img, 0, 0)
  return await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/png'),
  )
}
