import { hasSecret } from '../secrets.ts'
import { baseOf, bearer, keepKey, keyAt, keyId, listModels, reach, refused } from '../net/asking.ts'
import { t } from '../text/words.ts'
import { SPEECH_PROVIDERS } from './providers.ts'
import { OTHER } from '../ai/providers.ts'
import type { SpeechProvider } from '../api/voice.js'

export const known = (provider?: string | null) => (provider && Object.hasOwn(SPEECH_PROVIDERS, provider) ? SPEECH_PROVIDERS[provider as SpeechProvider] : undefined)

const secretId = (provider?: string | null) => keyId('speech', String(provider))
const AI_OPENAI = keyId('ai', 'openai')

export const keyOf = (provider?: string | null) => keyAt(secretId(provider)) ?? (provider === 'openai' ? keyAt(AI_OPENAI) : null)

export const borrowed = (provider: string) => provider === 'openai' && !hasSecret(secretId(provider)) && hasSecret(AI_OPENAI)

export const saveKey = (provider: string, key: string) => keepKey(secretId(provider), key)

export type Provider = { provider?: string | null; url?: string; model?: string };

const baseFor = ({ provider, url }: Provider) => baseOf(url, known(provider)?.url)

export function readiness({ provider, url, model }: Provider = {}) {
  const listed = known(provider)
  if (!listed) return t('Pick a speech provider in Settings → Writing.')
  if (provider === 'other' && !url?.trim()) return t('Settings → Writing needs the address of the speech server.')
  if (provider !== 'other' && !keyOf(provider)) return t('Settings → Writing needs your {name} key.', { name: listed.name })
  if (!(model?.trim() || listed.model)) return t('Pick a speech model in Settings → Writing.')
  return null
}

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

export async function models(config: Provider) {
  const why = readiness({ ...config, model: config.model || 'any' })
  if (why) throw new Error(why)
  const ids = (await listModels(asked(config.provider), baseFor(config), keyOf(config.provider))).map((model) => model.id).sort()
  const speech = (id: string) => /whisper|transcri|voxtral|scribe|speech/i.test(id)
  return [...ids.filter(speech), ...ids.filter((id) => !speech(id))]
}

const asked = (provider: Provider['provider']) => ({ id: provider ?? '', name: (known(provider) ?? OTHER).name })
