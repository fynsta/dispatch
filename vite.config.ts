import react from '@vitejs/plugin-react'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { describeBuild } from './server/build.js'

/** Writes which commit the build is made from beside the UI, as build.json, for the log to say (server/build.js). */
const buildInfo = (): Plugin => ({
  name: 'dispatch-build-info',
  apply: 'build',
  writeBundle({ dir }) {
    const build = describeBuild(import.meta.dirname)
    if (build && dir) writeFileSync(join(dir, 'build.json'), `${JSON.stringify(build)}\n`)
  },
})

export default defineConfig({
  root: 'ui',
  base: './',
  plugins: [react(), buildInfo()],
  // One chunk on purpose: the window loads it from disk, where splitting would only add loading states. The limit
  // still warns if it grows well past today's 1.6 MB.
  build: { outDir: '../dist/ui', emptyOutDir: true, chunkSizeWarningLimit: 2500 },
  // In development the UI runs here and the headless backend (npm run backend) on 4517.
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:4517', '/source': 'http://127.0.0.1:4517' } },
})
