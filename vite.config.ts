import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'ui',
  base: './',
  plugins: [react()],
  build: { outDir: '../dist/ui', emptyOutDir: true },
  // In development the UI runs here and the headless backend (npm run backend) on 4517.
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:4517' } },
})
