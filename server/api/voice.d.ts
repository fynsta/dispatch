// Dictation's routes (server/routes/voice.js).
import type { App as AppOf } from './routes.js'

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

export type Routes = {}
export type App = AppOf<Routes>
