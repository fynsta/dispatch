// Dictation's routes (server/routes/voice.ts).
import * as v from 'valibot'
import { elsewhere, nothing, type Contracts } from './contract.ts'

export const VoiceEngine = v.picklist(['apple', 'whisper', 'provider'])
export type VoiceEngine = v.InferOutput<typeof VoiceEngine>
export const SpeechProvider = v.picklist(['groq', 'mistral', 'openai', 'other'])
export type SpeechProvider = v.InferOutput<typeof SpeechProvider>
export const VoiceLanguage = v.picklist(['en', 'de'])
export type VoiceLanguage = v.InferOutput<typeof VoiceLanguage>
/** The status of a language's model for Apple's recognition on this Mac. */
export const ModelStatus = v.picklist(['installed', 'downloadable', 'downloading', 'unsupported', 'settings'])
export type ModelStatus = v.InferOutput<typeof ModelStatus>
const WhisperModel = v.picklist(['turbo', 'small'])
const Downloaded = v.object({ size: v.number(), here: v.boolean() })
/**
 * Settings → Writing → Dictation (see server/voice/voice.ts): whether it is on, the two languages, the engine in use and
 * the available ones, Apple's recognition status, Whisper's model and which are downloaded, the speech provider with the
 * end of its key (`borrowed` when it is Settings → AI's), Tidy up, spoken commands, seconds sent to a provider this
 * month, and `needs` (what must happen before dictating works) with `why` as a readable reason.
 */
export const VoiceState = v.object({
  on: v.boolean(),
  languages: v.array(VoiceLanguage),
  engine: v.nullable(VoiceEngine),
  engines: v.object({ apple: v.boolean(), whisper: v.boolean() }),
  /** `locales`: each language's model on this Mac. */
  apple: v.nullable(v.object({ authorized: v.string(), locales: v.record(VoiceLanguage, ModelStatus), recognizer: v.picklist(['analyzer', 'recognizer']) })),
  model: WhisperModel,
  models: v.object({ turbo: Downloaded, small: Downloaded }),
  provider: v.nullable(SpeechProvider),
  providerModel: v.nullable(v.string()),
  url: v.nullable(v.string()),
  key: v.nullable(v.string()),
  borrowed: v.boolean(),
  tidy: v.picklist(['ask', 'always']),
  commands: v.boolean(),
  usage: v.number(),
  needs: v.nullable(v.picklist(['choice', 'download', 'provider', 'helper'])),
  why: v.nullable(v.string()),
})
export type VoiceState = v.InferOutput<typeof VoiceState>

/** The changes Settings → Writing → Dictation can send: its fields, and `key` (the speech provider's key, or empty to remove it). */
export const VoiceChange = v.object({ ...v.partial(v.pick(VoiceState, ['on', 'commands', 'engine', 'model', 'tidy', 'languages', 'provider', 'providerModel', 'url'])).entries, key: v.optional(v.string()) })
export type VoiceChange = v.InferOutput<typeof VoiceChange>
/** What to download: one of Whisper's models, or Apple's model for a language. */
export const VoiceDownload = v.union([v.object({ model: WhisperModel }), v.object({ language: VoiceLanguage })])
export type VoiceDownload = v.InferOutput<typeof VoiceDownload>
/** One download progress line: `progress` as a fraction, `done`, or `error`. */
const DownloadLine = v.object({ progress: v.optional(v.number()), done: v.optional(v.boolean()), error: v.optional(v.string()) })
/** Start dictating in `language` (default: the first of the two configured), with `names` from the conversation as words to expect. */
export const ListenRequest = v.object({ language: v.optional(VoiceLanguage), names: v.optional(v.array(v.string())) })
export type ListenRequest = v.InferOutput<typeof ListenRequest>
/** A session at start: its ID (to which audio and stop are posted), and the engine and language used. */
export const VoiceSession = v.object({ id: v.string(), engine: VoiceEngine, language: VoiceLanguage })
export type VoiceSession = v.InferOutput<typeof VoiceSession>
/**
 * One line of what a session hears: words still changing (`volatile`), settled words (`final`), a `slow` notice, an
 * error (with Apple's `code` if it gives one), or the end and its reason (`stopped`).
 */
export const Heard = v.object({ volatile: v.optional(v.string()), final: v.optional(v.string()), notice: v.optional(v.literal('slow')), error: v.optional(v.string()), code: v.optional(v.string()), stopped: v.optional(v.picklist(['stopped', 'silence', 'dropped', 'engine'])) })
export type Heard = v.InferOutput<typeof Heard>
/** What /api/voice/listen streams: the session first, then what is heard. */
const ListenLine = v.object({ ...Heard.entries, ...v.partial(VoiceSession).entries })

export const routes = {
  'GET /api/voice': { answer: VoiceState },
  'PUT /api/voice': { body: VoiceChange, answer: VoiceState },
  'POST /api/voice/check': { answer: v.object({ models: v.array(v.string()) }) },
  // Each is 'granted', 'denied', 'restricted' or 'not-determined'; `recognition` is null when Apple's recognition needs no permission.
  'POST /api/voice/microphone': { answer: v.object({ microphone: v.string(), recognition: v.nullable(v.string()) }) },
  'POST /api/voice/system-settings': { body: v.object({ what: v.optional(v.picklist(['microphone', 'recognition'])) }), answer: nothing },
  'DELETE /api/voice/models/:model': { answer: VoiceState },
  'POST /api/voice/download': { body: VoiceDownload, answer: elsewhere, lines: DownloadLine },
  // Refused with `needs` set to what must happen first.
  'POST /api/voice/listen': { body: ListenRequest, answer: elsewhere, lines: ListenLine },
  // The session's audio as raw bytes (apiBytes), not JSON.
  'POST /api/voice/:id/audio': { answer: nothing },
  'POST /api/voice/:id/stop': { body: v.object({ reason: v.optional(v.picklist(['stopped', 'silence'])) }), answer: nothing },
} satisfies Contracts
