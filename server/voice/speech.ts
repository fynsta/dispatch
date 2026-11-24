import { hasSecret } from '../secrets.ts'
import { baseOf, bearer, keepKey, keyAt, keyId, listModels, reach, refused } from '../net/asking.ts'
import { t } from '../text/words.ts'
import { SPEECH_PROVIDERS } from './providers.ts'
import { OTHER } from '../ai/providers.ts'
import type { SpeechProvider } from '../api/voice.js'

/*
 * Speech providers using the user's own key, like AI (ai.ts): audio goes from here to the chosen provider, phrase by
 * phrase, and nowhere else. Each speaks OpenAI's transcription API (POST /audio/transcriptions with a WAV, the model,
 * and optionally language and prompt), or close to it; so does a Whisper server on this computer, configured as *Other*.
 * The key is stored sealed as `speech:<provider>`; an OpenAI key already in Settings → AI also serves OpenAI here.
 * VOICE.md has the design.
 */

/** The provider config for a name from a request or settings; undefined for names not in SPEECH_PROVIDERS (such as "constructor"). */
export const known = (provider?: string | null) => (provider && Object.hasOwn(SPEECH_PROVIDERS, provider) ? SPEECH_PROVIDERS[provider as SpeechProvider] : undefined)

const secretId = (provider?: string | null) => keyId('speech', String(provider))
const AI_OPENAI = keyId('ai', 'openai')

/** The key for `provider`: its own, or for OpenAI the one from Settings → AI; null if none. */
export const keyOf = (provider?: string | null) => keyAt(secretId(provider)) ?? (provider === 'openai' ? keyAt(AI_OPENAI) : null)

/** Whether the key in use is Settings → AI's rather than the provider's own. */
export const borrowed = (provider: string) => provider === 'openai' && !hasSecret(secretId(provider)) && hasSecret(AI_OPENAI)

/** Stores `key` for `provider`, or removes it when empty. */
export const saveKey = (provider: string, key: string) => keepKey(secretId(provider), key)

export type Provider = { provider?: string | null; url?: string; model?: string };

const baseFor = ({ provider, url }: Provider) => baseOf(url, known(provider)?.url)

/** A user-readable reason the provider can't be used yet, or null when it is ready. */
export function readiness({ provider, url, model }: Provider = {}) {
  const listed = known(provider)
  if (!listed) return t('Pick a speech provider in Settings → Writing.')
  if (provider === 'other' && !url?.trim()) return t('Settings → Writing needs the address of the speech server.')
  if (provider !== 'other' && !keyOf(provider)) return t('Settings → Writing needs your {name} key.', { name: listed.name })
  if (!(model?.trim() || listed.model)) return t('Pick a speech model in Settings → Writing.')
  return null
}

/**
 * Transcribes `audio` (a WAV) with the provider in `config` ({ provider, url, model }). `language` is a hint, `prompt`
 * lists words to expect (such as names in a conversation), and `path` is the transcription endpoint on a server. A
 * `partial` phrase (still being spoken) is flagged in a field real servers ignore and the demos' stand-in reads.
 */
export async function transcribe(config: Provider, audio: Buffer, { language, prompt, signal, path = '/audio/transcriptions', partial = false }: { language?: string; prompt?: string; signal?: AbortSignal; path?: string; partial?: boolean } = {}) {
  const form = new FormData()
  form.append('file', new Blob([(audio as BlobPart)],{ type: 'audio/wav' }), 'speech.wav')
  form.append('model', config.model?.trim() || known(config.provider)?.model || '')
  form.append('response_format', 'json')
  if (language) form.append('language', language)
  if (prompt) form.append('prompt', prompt)
  if (partial) form.append('partial', 'true')
  const base = baseFor(config)
  const response = await reach(asked(config.provider), base, `${base}${path}`, { method: 'POST', body: form, headers: bearer(keyOf(config.provider)), signal })
  if (!response.ok) throw await refused(asked(config.provider), response)
  const body = await response.json().catch(() => ({}))
  return String(body.text ?? '').trim()
}

/** The models the key can use (which shows it works), speech models first. */
export async function models(config: Provider) {
  const why = readiness({ ...config, model: config.model || 'any' })
  if (why) throw new Error(why)
  const ids = (await listModels(asked(config.provider), baseFor(config), keyOf(config.provider))).map((model) => model.id).sort()
  const speech = (id: string) => /whisper|transcri|voxtral|scribe|speech/i.test(id)
  return [...ids.filter(speech), ...ids.filter((id) => !speech(id))]
}

const asked = (provider: Provider['provider']) => ({ id: provider ?? '', name: (known(provider) ?? OTHER).name })
