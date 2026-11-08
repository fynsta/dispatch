import { afterAll } from 'vitest'
import { setPlatform } from '../server/platform.ts'
import { platform, remove, userData } from './platform.ts'

// The server is given a throwaway app data folder, as startServer would be given the app's.
setPlatform(platform)

// Dictation finds no helper for Apple's recognition and no Whisper, whatever this machine has built, unless a test says.
process.env.DISPATCH_SPEECH_HELPER ??= 'none'
process.env.DISPATCH_WHISPER ??= 'none'
// Nor does mail go into this Mac's Spotlight, unless a test gives a stand-in (test/fake-spotlight.ts).
process.env.DISPATCH_SPOTLIGHT_HELPER ??= 'none'
// Nor is mail translated by this Mac's Apple translation, unless a test gives a stand-in (test/fake-translate.ts).
process.env.DISPATCH_TRANSLATE_HELPER ??= 'none'
// Booking takes the test servers' example.com, which takes no mail out there (booking.ts `takesMail`).
process.env.DISPATCH_MAIL_DNS ??= 'none'

// Nor does a test reach a server out there: what would ask Google, Graph or a site must be stood in, or answered by a
// server of the test's own on this machine.
const fetchHere = globalThis.fetch
globalThis.fetch = (input, init) => {
  const { hostname } = new URL(input instanceof Request ? input.url : String(input))
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname)) return Promise.reject(new Error(`A test reached ${hostname}; stand in what asks it.`))
  return fetchHere(input, init)
}

afterAll(() => remove(userData))
