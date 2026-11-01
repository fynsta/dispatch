import { getSecret, hasSecret, removeSecret, setSecret } from '../secrets.ts'
import { computer } from '../system.ts'
import { phrase, t } from '../words.ts'

/*
 * Speech providers, with the user's own key, as AI has (ai.ts): the voice goes from here to the provider picked, phrase by
 * phrase, and nowhere else. Each speaks OpenAI's transcription API (POST /audio/transcriptions, a WAV and the model, with
 * the language and a prompt), or near enough; so does a Whisper server on this computer, as *Other*. The key is kept
 * sealed as `speech:<provider>`; an OpenAI key already in Settings → AI does for OpenAI here too. VOICE.md has the design.
 */

export const PROVIDERS: Record<import('../api/voice.js').SpeechProvider, { name: string; url?: string; model: string }> = {
  groq: { name: 'Groq', url: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  mistral: { name: 'Mistral', url: 'https://api.mistral.ai/v1', model: 'voxtral-mini-latest' },
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-transcribe' },
  other: { name: phrase('the server'), model: 'whisper-1' },
}

/**
 * A provider by its name, which a request or the settings give: none for one that isn't PROVIDERS' own, such as "constructor".
 */
export const known =(provider?: string | null) => (provider && Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[(provider as import('../api/voice.js').SpeechProvider)] : undefined)

const secretId = (provider?: string | null) => `speech:${provider}`

/**
 * The key for `provider`: its own, or for OpenAI the one Settings → AI keeps; null without one.
 */
export function keyOf(provider?: string | null) {
  if (hasSecret(secretId(provider))) return getSecret(secretId(provider))
  if (provider === 'openai' && hasSecret('ai:openai')) return getSecret('ai:openai')
  return null
}

/**
 * Whether the key is Settings → AI's rather than one of its own.
 */
export const borrowed = (provider: string) => provider === 'openai' && !hasSecret(secretId(provider)) && hasSecret('ai:openai')

/**
 * Keeps `key` for `provider`, or, empty, removes it.
 */
export function saveKey(provider: string, key: string) {
  if (key.trim()) setSecret(secretId(provider), key.trim())
  else removeSecret(secretId(provider))
}

export type Provider = { provider?: string | null; url?: string; model?: string };

/**
 * Where the provider is: its own address, or for another server the one given.
 */
export const baseOf = ({ provider, url }: Provider) => (url?.trim() || known(provider)?.url || '').replace(/\/+$/, '')

/**
 * Why the provider can't be asked yet, in words for the user, or null.
 */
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
 * What `audio` (a WAV) says, as the provider in `c` = { provider, url, model } hears it, in `language` (a hint) and with
 * `prompt`, words to expect such as the names in a conversation. `path` is where a server takes it. A `partial` phrase,
 * one still being said, says so in a field servers ignore and the demos' stand-in reads.
 */
export async function transcribe(c: Provider, audio: Buffer, { language, prompt, signal, path = '/audio/transcriptions', partial = false }: { language?: string; prompt?: string; signal?: AbortSignal; path?: string; partial?: boolean } = {}) {
  const form = new FormData()
  form.append('file', new Blob([(audio as BlobPart)],{ type: 'audio/wav' }), 'speech.wav')
  form.append('model', c.model?.trim() || known(c.provider)?.model || '')
  form.append('response_format', 'json')
  if (language) form.append('language', language)
  if (prompt) form.append('prompt', prompt)
  if (partial) form.append('partial', 'true')
  const base = baseOf(c)
  const response = await reach(c.provider, base, `${base}${path}`, { method: 'POST', body: form, headers: headers(keyOf(c.provider)), signal })
  if (!response.ok) throw await refused(c.provider, response)
  const body = await response.json().catch(() => ({}))
  return String(body.text ?? '').trim()
}

/**
 * The models the key may use, which shows that it works, with the speech ones first.
 */
export async function models(c: Provider) {
  const why = readiness({ ...c, model: c.model || 'any' })
  if (why) throw new Error(why)
  const base = baseOf(c)
  const response = await reach(c.provider, base, `${base}/models`, { headers: headers(keyOf(c.provider)) })
  if (!response.ok) throw await refused(c.provider, response)
  const ids: string[] = ((await response.json()).data ?? []).map((m: { id: string }) => m.id).sort()
  const speech = (id: string) => /whisper|transcri|voxtral|scribe|speech/i.test(id)
  return [...ids.filter(speech), ...ids.filter((id) => !speech(id))]
}

/**
 * fetch, saying in words when the provider can't be reached at all.
 */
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

/**
 * What a provider's refusal means, in words for the user.
 */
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
