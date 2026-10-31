import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Times are read and shown in local time; tests fix the zone, one with summer time, so they agree on every machine.
process.env.TZ = 'Europe/Berlin'

export default defineConfig({
  test: {
    // Beside other agents' runs on one Mac, a worker for every core starves them all; each file still gets a worker of its own.
    maxWorkers: 4,
    projects: [
      {
        test: {
          name: 'server',
          // The Raycast extension's way to Dispatch is tried against the server too.
          include: ['main.test.js', 'desktop/**/*.test.js', 'server/**/*.test.js', 'raycast/src/**/*.test.ts'],
          exclude: ['server/**/*.servers.test.js'],
          environment: 'node',
          setupFiles: ['test/server-setup.js'],
          // The Windows runner, loaded, takes some of index.test.js's over five seconds.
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
          // React renders through setImmediate here; faked, every render would wait for the fake clock to move.
          fakeTimers: { toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] },
          // GitHub's runners take the app's tests up to fifteen times as long as a Mac, the first in a file longest: under a
          // second here, over twenty there.
          ...(process.env.CI && { testTimeout: 60_000 }),
        },
      },
      // Against real mail servers in Docker, which test/servers.sh starts: npm run test:servers.
      {
        test: {
          name: 'servers',
          include: ['server/**/*.servers.test.js'],
          environment: 'node',
          setupFiles: ['test/server-setup.js'],
          testTimeout: 30_000,
          hookTimeout: 60_000,
          fileParallelism: false,
        },
      },
    ],
  },
})
