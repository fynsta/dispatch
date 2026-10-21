import { rmSync } from 'node:fs'
import { afterAll, vi } from 'vitest'

// The server runs inside Electron; in tests a stand-in gives it a throwaway app data folder.
vi.mock('electron', () => import('./electron.js'))

afterAll(async () => {
  const { userData } = await import('./electron.js')
  rmSync(userData, { recursive: true, force: true })
})
