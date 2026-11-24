import react from '@vitejs/plugin-react'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { describeBuild } from './server/build.ts'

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
  build: { outDir: '../dist/ui', emptyOutDir: true, chunkSizeWarningLimit: 2500 },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:4517', '/source': 'http://127.0.0.1:4517' } },
})
