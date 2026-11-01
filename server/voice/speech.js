import { getSecret, hasSecret, removeSecret, setSecret } from '../secrets.js'
import { computer } from '../system.js'
import { phrase, t } from '../words.js'

/*
 * Speech providers, with the user's own key, as AI has (ai.js): the voice goes from here to the provider picked, phrase by
 * phrase, and nowhere else. Each speaks OpenAI's transcription API (POST /audio/transcriptions, a WAV and the model, with
 * the language and a prompt), or near enough; so does a Whisper server on this computer, as *Other*. The key is kept
 * sealed as `speech:<provider>`; an OpenAI key already in Settings → AI does for OpenAI here too. VOICE.md has the design.
 */

export const PROVIDERS = {
  groq: { name: 'Groq', url: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  mistral: { name: 'Mistral', url: 'https://api.mistral.ai/v1', model: 'voxtral-mini-latest' },
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-transcribe' },
  other: { name: phrase('the server'), model: 'whisper-1' },
}

const secretId = (provider) => `speech:${provider}`

/** The key for `provider`: its own, or for OpenAI the one Settings → AI keeps; null without one. */
export function keyOf(provider) {
  if (hasSecret(secretId(provider))) return getSecret(secretId(provider))
  if (provider === 'openai' && hasSecret('ai:openai')) return getSecret('ai:openai')
  return null
}

/** Whether the key is Settings → AI's rather than one of its own. */
export const borrowed = (provider) => provider === 'openai' && !hasSecret(secretId(provider)) && hasSecret('ai:openai')

/** Keeps `key` for `provider`, or, empty, removes it. */
export function saveKey(provider, key) {
  if (key.trim()) setSecret(secretId(provider), key.trim())
  else removeSecret(secretId(provider))
}

/** @typedef {{ provider?: string, url?: string, model?: string }} Provider */

/**
 * Where the provider is: its own address, or for another server the one given.
 * @param {Provider} c
 */
export const baseOf = ({ provider, url }) => (url?.trim() || PROVIDERS[provider]?.url || '').replace(/\/+$/, '')

/**
 * Why the provider can't be asked yet, in words for the user, or null.
 * @param {Provider} [c]
 */
export function readiness({ provider, url, model } = {}) {
  if (!PROVIDERS[provider]) return t('Pick a speech provider in Settings → Writing.')
  if (provider === 'other' && !url?.trim()) return t('Settings → Writing needs the address of the speech server.')
  if (provider !== 'other' && !keyOf(provider)) return t('Settings → Writing needs your {name} key.', { name: PROVIDERS[provider].name })
  if (!(model?.trim() || PROVIDERS[provider].model)) return t('Pick a speech model in Settings → Writing.')
  return null
}

const headers = (key) => (key ? { authorization: `Bearer ${key}` } : {})

/**
 * What `audio` (a WAV) says, as the provider in `c` = { provider, url, model } hears it, in `language` (a hint) and with
 * `prompt`, words to expect such as the names in a conversation. `path` is where a server takes it. A `partial` phrase,
 * one still being said, says so in a field servers ignore and the demos' stand-in reads.
 * @param {Provider} c
 * @param {BlobPart} audio
 * @param {{ language?: string, prompt?: string, signal?: AbortSignal, path?: string, partial?: boolean }} [options]
 */
export async function transcribe(c, audio, { language, prompt, signal, path = '/audio/transcriptions', partial = false } = {}) {
  const form = new FormData()
  form.append('file', new Blob([audio], { type: 'audio/wav' }), 'speech.wav')
  form.append('model', c.model?.trim() || PROVIDERS[c.provider]?.model)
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

/** The models the key may use, which shows that it works, with the speech ones first. */
export async function models(c) {
  const why = readiness({ ...c, model: c.model || 'any' })
  if (why) throw new Error(why)
  const base = baseOf(c)
  const response = await reach(c.provider, base, `${base}/models`, { headers: headers(keyOf(c.provider)) })
  if (!response.ok) throw await refused(c.provider, response)
  const ids = ((await response.json()).data ?? []).map((m) => m.id).sort()
  const speech = (id) => /whisper|transcri|voxtral|scribe|speech/i.test(id)
  return [...ids.filter(speech), ...ids.filter((id) => !speech(id))]
}

/** fetch, saying in words when the provider can't be reached at all. */
async function reach(provider, base, url, init) {
  try {
    return await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new Error(
      provider === 'other'
        ? t('Nothing answers at {address}. Is the server running?', { address: base })
        : computer(PROVIDERS[provider] ? t('{name} can’t be reached. Is this Mac online?', { name: PROVIDERS[provider].name }) : t('The provider can’t be reached. Is this Mac online?')),
    )
  }
}

/** What a provider's refusal means, in words for the user. */
async function refused(provider, response) {
  const name = t(PROVIDERS[provider]?.name ?? 'the server')
  const Name = name[0].toUpperCase() + name.slice(1)
  const body = await response.json().catch(() => ({}))
  const said = body.error?.message ?? (typeof body.error === 'string' ? body.error : typeof body.message === 'string' ? body.message : '')
  if (response.status === 401 || response.status === 403) return new Error(t('{name} didn’t accept the key.', { name: Name }))
  if (response.status === 429) return new Error(t('{name} says to slow down, or the key has no credit left.', { name: Name }) + (said ? ` (${said})` : ''))
  if (response.status === 404) return new Error(t('{name} doesn’t know that model.', { name: Name }) + (said ? ` (${said})` : ''))
  return new Error(said ? t('{name} answered {status}: {said}', { name: Name, status: response.status, said }) : t('{name} answered {status}.', { name: Name, status: response.status }))
}
