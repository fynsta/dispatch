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

afterAll(() => remove(userData))
