import { afterAll, vi } from 'vitest'

// The server runs inside Electron; in tests a stand-in gives it a throwaway app data folder.
vi.mock('electron', () => import('./electron.js'))

// Dictation finds no helper for Apple's recognition and no Whisper, whatever this machine has built, unless a test says.
process.env.DISPATCH_SPEECH_HELPER ??= 'none'
process.env.DISPATCH_WHISPER ??= 'none'
// Booking takes the test servers' example.com, which takes no mail out there (booking.js `takesMail`).
process.env.DISPATCH_MAIL_DNS ??= 'none'

afterAll(async () => {
  const { remove, userData } = await import('./electron.js')
  remove(userData)
})
