/**
 * Regenerates the hand-off files from the project file:
 *   npm run export
 * Reads data/galvany-screens.project.json (saved from the tool with "Save project")
 * and writes exports/screen-gradients.json and exports/screen_gradients.dart.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { handoffDart, handoffJson, sanitize } from '../src/project'

const input = process.argv[2] ?? 'data/galvany-screens.project.json'
const data = JSON.parse(readFileSync(input, 'utf8'))
const project = sanitize(data.project ?? data)
if (!project) throw new Error(`${input} is not a screen-gradients project`)

mkdirSync('exports', { recursive: true })
writeFileSync('exports/screen-gradients.json', handoffJson(project) + '\n')
writeFileSync('exports/screen_gradients.dart', handoffDart(project))
console.log(`Exported ${project.screens.length} screens to exports/`)
