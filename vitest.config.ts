import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Times are read and shown in local time; tests fix the zone, one with summer time, so they agree on every machine.
process.env.TZ = 'Europe/Berlin'

export default defineConfig({
  test: {
    // Beside other agents' runs on one Mac, a worker for every core starves them all; each file still gets a worker of its own.
    // GitHub's Windows runner has four cores, which four workers each rendering the whole app leave none to spare.
    maxWorkers: process.env.CI && process.platform === 'win32' ? 2 : 4,
    projects: [
      {
        test: {
          name: 'server',
          // The Raycast extension's way to Dispatch is tried against the server too.
          include: ['main.test.ts', 'desktop/**/*.test.ts', 'server/**/*.test.ts', 'raycast/src/**/*.test.ts', 'extensions/**/*.test.ts'],
          exclude: ['server/**/*.servers.test.ts'],
          environment: 'node',
          setupFiles: ['test/server-setup.ts'],
          // The Windows runner, loaded, takes some of index.test.ts's over five seconds.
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
          // second here, over twenty there. One that fails is tried once more there, so a race still unfound doesn't fail
          // the run; the log marks it "(retry x1)", to be found.
          // Here, above waitFor's five seconds (ui-setup.ts), so a wait that never comes true fails with what it waited for.
          ...(process.env.CI ? { testTimeout: 60_000, retry: 1 } : { testTimeout: 8000 }),
        },
      },
      // Against real mail servers in Docker, which test/servers.sh starts: npm run test:servers.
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
