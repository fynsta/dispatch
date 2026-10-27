// Dictation's routes (server/routes/voice.js).
import type { App as AppOf, Elsewhere } from './routes.js'

export type VoiceEngine = 'apple' | 'whisper' | 'provider'
export type SpeechProvider = 'groq' | 'mistral' | 'openai' | 'other'
export type VoiceLanguage = 'en' | 'de'
/** What a language's model is on this Mac, for Apple's recognition. */
export type ModelStatus = 'installed' | 'downloadable' | 'downloading' | 'unsupported' | 'settings'
/**
 * Settings → Writing → Dictation, as server/voice/voice.js says: on, the two languages, the engine used and those there are,
 * Apple's recognition as it stands, Whisper's model and which are downloaded, the speech provider with the end of its key
 * (or Settings → AI's, `borrowed`), Tidy up, spoken commands, the seconds sent
 * to a provider this month, and what stands between the user and dictating, `needs`, with `why` in words.
 */
export type VoiceState = {
  on: boolean
  languages: VoiceLanguage[]
  engine: VoiceEngine | null
  engines: { apple: boolean; whisper: boolean }
  apple: { authorized: string; locales: Record<string, ModelStatus>; recognizer: 'analyzer' | 'recognizer' } | null
  model: 'turbo' | 'small'
  models: Record<'turbo' | 'small', { size: number; here: boolean }>
  provider: SpeechProvider | null
  providerModel: string | null
  url: string | null
  key: string | null
  borrowed: boolean
  tidy: 'ask' | 'always'
  commands: boolean
  usage: number
  needs: null | 'choice' | 'download' | 'provider' | 'helper'
  why: string | null
}

/** What Settings → Writing → Dictation can be given: its fields, and `key`, the speech provider's key, or empty to remove it. */
export type VoiceChanges = Partial<Pick<VoiceState, 'on' | 'commands' | 'engine' | 'model' | 'tidy' | 'languages' | 'provider' | 'providerModel' | 'url'>> & { key?: string }
/** What to download: one of Whisper's models, or Apple's for a language. */
export type VoiceDownload = { model: 'turbo' | 'small' } | { language: VoiceLanguage }
/** A line of a download: how far it has come, a fraction; that it is done; or why it failed. */
export type DownloadLine = { progress?: number; done?: boolean; error?: string }
/** Dictating, in `language` (else the first of the two set), with `names` from the conversation as words to expect. */
export type ListenRequest = { language?: VoiceLanguage; names?: string[] }
/** A session as it starts: its ID, which its audio and its stop are posted to, and the engine and language that hear it. */
export type VoiceSession = { id: string; engine: VoiceEngine; language: VoiceLanguage }
/**
 * A line of what a session hears: words still changing, words that stay, a note that it is slow, an error with Apple's
 * `code` where it gives one, or the end and why.
 */
export type Heard = { volatile?: string; final?: string; notice?: 'slow'; error?: string; code?: string; stopped?: 'stopped' | 'silence' | 'dropped' | 'engine' }
/** What /api/voice/listen streams: the session first, then what is heard. */
export type ListenLine = Heard & Partial<VoiceSession>

export type Routes = {
  'GET /api/voice': { answer: VoiceState }
  'PUT /api/voice': { body: VoiceChanges; answer: VoiceState }
  'POST /api/voice/check': { answer: { models: string[] } }
  // Each 'granted', 'denied', 'restricted' or 'not-determined'; `recognition` null where Apple's recognition needs no asking.
  'POST /api/voice/microphone': { answer: { microphone: string; recognition: string | null } }
  'POST /api/voice/system-settings': { body: { what?: 'microphone' | 'recognition' }; answer: {} }
  'DELETE /api/voice/models/:model': { answer: VoiceState }
  // Lines of DownloadLine, read by apiLines.
  'POST /api/voice/download': { body: VoiceDownload; answer: Elsewhere }
  // Lines of ListenLine, read by apiLines; refused with `needs`, what must happen first.
  'POST /api/voice/listen': { body: ListenRequest; answer: Elsewhere }
  // The session's audio, as bytes (apiBytes), not JSON.
  'POST /api/voice/:id/audio': { body: Uint8Array; answer: {} }
  'POST /api/voice/:id/stop': { body: { reason?: 'stopped' | 'silence' }; answer: {} }
}
export type App = AppOf<Routes>
