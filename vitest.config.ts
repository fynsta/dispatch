import { availableParallelism } from 'node:os'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

process.env.TZ = 'Europe/Berlin'

export default defineConfig({
  test: {
    globalSetup: ['test/turn-setup.ts'],
    pool: 'threads',
    maxWorkers: Math.min(4, availableParallelism()),
    projects: [
      {
        test: {
          name: 'server',
          include: ['main.test.ts', 'desktop/**/*.test.ts', 'server/**/*.test.ts', 'raycast/src/**/*.test.ts', 'extensions/**/*.test.ts', 'scripts/**/*.test.ts'],
          exclude: ['server/**/*.servers.test.ts'],
          environment: 'node',
          setupFiles: ['test/server-setup.ts'],
          ...(process.env.CI && { testTimeout: 30_000 }),
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'ui',
          include: ['ui/src/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['test/ui-setup.ts'],
          fakeTimers: { toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] },
          testTimeout: process.env.CI ? 60_000 : 8000,
        },
      },
      {
        test: {
          name: 'servers',
          include: ['server/**/*.servers.test.ts'],
          environment: 'node',
          setupFiles: ['test/server-setup.ts'],
          testTimeout: 30_000,
          hookTimeout: 60_000,
          fileParallelism: false,
        },
      },
    ],
  },
})
