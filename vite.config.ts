import { defineConfig } from 'vite'

// Relative base: the built site works from any sub-path (e.g. GitHub Pages project sites).
// Fixed port: the browser keeps projects per address, so always using 5179 keeps saved screens visible.
export default defineConfig({ base: './', server: { port: 5179, strictPort: true } })
