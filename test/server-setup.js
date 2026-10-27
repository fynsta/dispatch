import { afterAll } from 'vitest'
import { setPlatform } from '../server/platform.js'
import { platform, remove, userData } from './platform.js'

// The server is given a throwaway app data folder, as startServer would be given the app's.
setPlatform(platform)

// Dictation finds no helper for Apple's recognition and no Whisper, whatever this machine has built, unless a test says.
process.env.DISPATCH_SPEECH_HELPER ??= 'none'
process.env.DISPATCH_WHISPER ??= 'none'
// Nor does mail go into this Mac's Spotlight, unless a test gives a stand-in (test/fake-spotlight.js).
process.env.DISPATCH_SPOTLIGHT_HELPER ??= 'none'
// Booking takes the test servers' example.com, which takes no mail out there (booking.js `takesMail`).
process.env.DISPATCH_MAIL_DNS ??= 'none'

afterAll(() => remove(userData))
