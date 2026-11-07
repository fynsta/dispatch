import { getSecret, hasSecret, removeSecret, setSecret } from '../secrets.ts'
import { computer } from '../text/system.ts'
import { t } from '../text/words.ts'
import type { SpeechProvider } from '../api/voice.js'
import { phrase } from '../text/i18n.ts'

/*
 * Speech providers using the user's own key, like AI (ai.ts): audio goes from here to the chosen provider, phrase by
 * phrase, and nowhere else. Each speaks OpenAI's transcription API (POST /audio/transcriptions with a WAV, the model,
 * and optionally language and prompt), or close to it; so does a Whisper server on this computer, configured as *Other*.
 * The key is stored sealed as `speech:<provider>`; an OpenAI key already in Settings → AI also serves OpenAI here.
 * VOICE.md has the design.
 */

export const PROVIDERS: Record<SpeechProvider, { name: string; url?: string; model: string }> = {
  groq: { name: 'Groq', url: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  mistral: { name: 'Mistral', url: 'https://api.mistral.ai/v1', model: 'voxtral-mini-latest' },
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-transcribe' },
  other: { name: phrase('the server'), model: 'whisper-1' },
}

/** The provider config for a name from a request or settings; undefined for names not in PROVIDERS (such as "constructor"). */
export const known =(provider?: string | null) => (provider && Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[(provider as SpeechProvider)] : undefined)

const secretId = (provider?: string | null) => `speech:${provider}`

/** The key for `provider`: its own, or for OpenAI the one from Settings → AI; null if none. */
export function keyOf(provider?: string | null) {
  if (hasSecret(secretId(provider))) return getSecret(secretId(provider))
  if (provider === 'openai' && hasSecret('ai:openai')) return getSecret('ai:openai')
  return null
}

/** Whether the key in use is Settings → AI's rather than the provider's own. */
export const borrowed = (provider: string) => provider === 'openai' && !hasSecret(secretId(provider)) && hasSecret('ai:openai')

/** Stores `key` for `provider`, or removes it when empty. */
export function saveKey(provider: string, key: string) {
  if (key.trim()) setSecret(secretId(provider), key.trim())
  else removeSecret(secretId(provider))
}

export type Provider = { provider?: string | null; url?: string; model?: string };

/** The provider's base URL: its own address, or the one given for another server. */
export const baseOf = ({ provider, url }: Provider) => (url?.trim() || known(provider)?.url || '').replace(/\/+$/, '')

/** A user-readable reason the provider can't be used yet, or null when it is ready. */
export function readiness({ provider, url, model }: Provider = {}) {
  const listed = known(provider)
  if (!listed) return t('Pick a speech provider in Settings → Writing.')
  if (provider === 'other' && !url?.trim()) return t('Settings → Writing needs the address of the speech server.')
  if (provider !== 'other' && !keyOf(provider)) return t('Settings → Writing needs your {name} key.', { name: listed.name })
  if (!(model?.trim() || listed.model)) return t('Pick a speech model in Settings → Writing.')
  return null
}

const headers = (key: string | null): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {})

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
  const base = baseOf(config)
  const response = await reach(config.provider, base, `${base}${path}`, { method: 'POST', body: form, headers: headers(keyOf(config.provider)), signal })
  if (!response.ok) throw await refused(config.provider, response)
  const body = await response.json().catch(() => ({}))
  return String(body.text ?? '').trim()
}

/** The models the key can use (which shows it works), speech models first. */
export async function models(config: Provider) {
  const why = readiness({ ...config, model: config.model || 'any' })
  if (why) throw new Error(why)
  const base = baseOf(config)
  const response = await reach(config.provider, base, `${base}/models`, { headers: headers(keyOf(config.provider)) })
  if (!response.ok) throw await refused(config.provider, response)
  const ids: string[] = ((await response.json()).data ?? []).map((model: { id: string }) => model.id).sort()
  const speech = (id: string) => /whisper|transcri|voxtral|scribe|speech/i.test(id)
  return [...ids.filter(speech), ...ids.filter((id) => !speech(id))]
}

/** `fetch` that throws a readable error when the provider can't be reached at all. */
async function reach(provider: Provider['provider'], base: string, url: string, init: RequestInit) {
  try {
    return await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    const listed = known(provider)
    throw new Error(
      provider === 'other'
        ? t('Nothing answers at {address}. Is the server running?', { address: base })
        : computer(listed ? t('{name} can’t be reached. Is this Mac online?', { name: listed.name }) : t('The provider can’t be reached. Is this Mac online?')),
    )
  }
}

/** Turns a provider's error response into a user-readable error. */
async function refused(provider: Provider['provider'], response: Response) {
  const name = t(known(provider)?.name ?? 'the server')
  const Name = name[0].toUpperCase() + name.slice(1)
  const body = await response.json().catch(() => ({}))
  const said = body.error?.message ?? (typeof body.error === 'string' ? body.error : typeof body.message === 'string' ? body.message : '')
  if (response.status === 401 || response.status === 403) return new Error(t('{name} didn’t accept the key.', { name: Name }))
  if (response.status === 429) return new Error(t('{name} says to slow down, or the key has no credit left.', { name: Name }) + (said ? ` (${said})` : ''))
  if (response.status === 404) return new Error(t('{name} doesn’t know that model.', { name: Name }) + (said ? ` (${said})` : ''))
  return new Error(said ? t('{name} answered {status}: {said}', { name: Name, status: response.status, said }) : t('{name} answered {status}.', { name: Name, status: response.status }))
}
