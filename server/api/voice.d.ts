// Dictation's routes (server/routes/voice.ts).
import type { App as AppOf, Elsewhere } from './routes.js'

export type VoiceEngine = 'apple' | 'whisper' | 'provider'
export type SpeechProvider = 'groq' | 'mistral' | 'openai' | 'other'
export type VoiceLanguage = 'en' | 'de'
/** The status of a language's model for Apple's recognition on this Mac. */
export type ModelStatus = 'installed' | 'downloadable' | 'downloading' | 'unsupported' | 'settings'
/**
 * Settings → Writing → Dictation (see server/voice/voice.ts): whether it is on, the two languages, the engine in use and
 * the available ones, Apple's recognition status, Whisper's model and which are downloaded, the speech provider with the
 * end of its key (`borrowed` when it is Settings → AI's), Tidy up, spoken commands, seconds sent to a provider this
 * month, and `needs` (what must happen before dictating works) with `why` as a readable reason.
 */
export type VoiceState = {
  on: boolean
  languages: VoiceLanguage[]
  engine: VoiceEngine | null
  engines: { apple: boolean; whisper: boolean }
  /** `locales`: each language's model on this Mac. */
  apple: { authorized: string; locales: Partial<Record<VoiceLanguage, ModelStatus>>; recognizer: 'analyzer' | 'recognizer' } | null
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

/** The changes Settings → Writing → Dictation can send: its fields, and `key` (the speech provider's key, or empty to remove it). */
export type VoiceChanges = Partial<Pick<VoiceState, 'on' | 'commands' | 'engine' | 'model' | 'tidy' | 'languages' | 'provider' | 'providerModel' | 'url'>> & { key?: string }
/** What to download: one of Whisper's models, or Apple's model for a language. */
export type VoiceDownload = { model: 'turbo' | 'small' } | { language: VoiceLanguage }
/** One download progress line: `progress` as a fraction, `done`, or `error`. */
export type DownloadLine = { progress?: number; done?: boolean; error?: string }
/** Start dictating in `language` (default: the first of the two configured), with `names` from the conversation as words to expect. */
export type ListenRequest = { language?: VoiceLanguage; names?: string[] }
/** A session at start: its ID (to which audio and stop are posted), and the engine and language used. */
export type VoiceSession = { id: string; engine: VoiceEngine; language: VoiceLanguage }
/**
 * One line of what a session hears: words still changing (`volatile`), settled words (`final`), a `slow` notice, an
 * error (with Apple's `code` if it gives one), or the end and its reason (`stopped`).
 */
export type Heard = { volatile?: string; final?: string; notice?: 'slow'; error?: string; code?: string; stopped?: 'stopped' | 'silence' | 'dropped' | 'engine' }
/** What /api/voice/listen streams: the session first, then what is heard. */
export type ListenLine = Heard & Partial<VoiceSession>

export type Routes = {
  'GET /api/voice': { answer: VoiceState }
  'PUT /api/voice': { body: VoiceChanges; answer: VoiceState }
  'POST /api/voice/check': { answer: { models: string[] } }
  // Each is 'granted', 'denied', 'restricted' or 'not-determined'; `recognition` is null when Apple's recognition needs no permission.
  'POST /api/voice/microphone': { answer: { microphone: string; recognition: string | null } }
  'POST /api/voice/system-settings': { body: { what?: 'microphone' | 'recognition' }; answer: {} }
  'DELETE /api/voice/models/:model': { answer: VoiceState }
  'POST /api/voice/download': { body: VoiceDownload; answer: Elsewhere; lines: DownloadLine }
  // Refused with `needs` set to what must happen first.
  'POST /api/voice/listen': { body: ListenRequest; answer: Elsewhere; lines: ListenLine }
  // The session's audio as raw bytes (apiBytes), not JSON.
  'POST /api/voice/:id/audio': { body: Uint8Array; answer: {} }
  'POST /api/voice/:id/stop': { body: { reason?: 'stopped' | 'silence' }; answer: {} }
}
export type App = AppOf<Routes>
