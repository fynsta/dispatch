import { afterAll, vi } from 'vitest'

// The server runs inside Electron; in tests a stand-in gives it a throwaway app data folder.
vi.mock('electron', () => import('./electron.js'))

afterAll(async () => {
  const { remove, userData } = await import('./electron.js')
  remove(userData)
})
