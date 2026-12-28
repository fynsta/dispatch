import Anthropic from '@anthropic-ai/sdk'
import { hasSecret } from '../secrets.ts'
import { findAccount, listAccounts } from '../accounts/accounts.ts'
import { storedSetting, updateSettings } from '../settings.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import { HOUR_MS, SECOND_MS, thisMonth } from '../text/dates.ts'
import { eventData } from '../text/lines.ts'
import { baseOf, bearer, keepKey, keyAt, keyId, lastFour, listModels, reach, refused, refusedWith, unanswered } from '../net/asking.ts'
import { isLoopback } from '../net/public-only.ts'
import { hostIn } from '../net/hosts.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'
import type { AiChange, AiProvider, AiState } from '../api/ai.ts'
import { AI_PROVIDERS } from './providers.ts'

export type Tokens = { input: number; output: number }
export type ModelUse = Tokens & { cost: number | null }
export type MonthUse = Tokens & { models?: Record<string, ModelUse> }
export type AiConfig = { on?: boolean; provider?: AiProvider; model?: string | null; quick?: string | null; url?: string; style?: string; left?: string[]; usage?: Record<string, MonthUse> }
export type Listed = { id: string; name?: string; created: number }

const PRICES: Record<string, [ number, number, { over: number; price: [ number, number ] }? ]> = {
  'claude-fable-5-1': [10, 50],
  'claude-fable-5': [10, 50],
  'claude-mythos-5-1': [10, 50],
  'claude-opus-5-5': [4, 20],
  'claude-opus-5': [5, 25],
  'claude-opus-4-8': [5, 25],
  'claude-opus-4-7': [5, 25],
  'claude-opus-4-6': [5, 25],
  'claude-sonnet-5-5': [2, 10],
  'claude-sonnet-5': [2, 10],
  'claude-sonnet-4-6': [3, 15],
  'claude-haiku-5-5': [0.1, 0.5, { over: 100_000, price: [0.5, 2.5] }],
  'claude-haiku-4-5': [1, 5],
}

const config = (): AiConfig => storedSetting<AiConfig>('ai') ?? {}
const secretId = (provider: AiProvider) => keyId('ai', provider)

const keyOf = (provider: AiProvider) => keyAt(secretId(provider))

const baseFor = ({ provider, url }: Pick<AiConfig, 'provider' | 'url'>) => baseOf(url, provider && AI_PROVIDERS[provider]?.url)

function readiness(c = config()) {
  if (!c.on) return t('AI is off. Turn it on in Settings → AI.')
  if (!c.provider || !AI_PROVIDERS[c.provider]) return t('Pick a provider in Settings → AI.')
  if (c.provider === 'other' && !c.url?.trim()) return t('Enter the server’s address in Settings → AI.')
  if (c.provider !== 'other' && !hasSecret(secretId(c.provider))) return t('Add your {name} key in Settings → AI.', { name: AI_PROVIDERS[c.provider].name })
  if (!c.model?.trim()) return t('Pick a model in Settings → AI.')
  return null
}

export function state() {
  const c = config()
  const key = c.provider ? keyOf(c.provider) : null
  return {
    on: c.on === true,
    provider: c.provider ?? null,
    model: c.model ?? null,
    quick: c.quick ?? null,
    url: c.url ?? null,
    style: c.style ?? '',
    left: c.left ?? [],
    key: lastFour(key),
    ready: readiness(c) === null,
    resolved: { model: known(c, c.model), quick: known(c, c.quick) },
    usage: usageOf(c.usage?.[thisMonth()]),
  }
}

function usageOf(used: Partial<MonthUse> = {}): AiState['usage'] {
  const models: AiState['usage']['models'] = Object.entries(used.models ?? {}).map(([model, m]) => ({ model, input: m.input, output: m.output, cost: m.cost ?? null }))
  const rest = { input: (used.input ?? 0) - models.reduce((n, m) => n + m.input, 0), output: (used.output ?? 0) - models.reduce((n, m) => n + m.output, 0) }
  if (rest.input > 0 || rest.output > 0) models.push({ model: null, ...rest, cost: null })
  models.sort((a, b) => b.input + b.output - (a.input + a.output))
  return {
    input: used.input ?? 0,
    output: used.output ?? 0,
    cost: models.reduce((n, m) => n + (m.cost ?? 0), 0),
    priced: models.every((m) => m.cost !== null),
    models,
  }
}

export function change({ key, ...changes }: AiChange) {
  const before = config()
  const next = { ...before }
  if (typeof changes.on === 'boolean') next.on = changes.on
  if (changes.provider !== undefined && changes.provider !== before.provider) {
    if (!changes.provider || !Object.hasOwn(AI_PROVIDERS, changes.provider)) throw new Error(t('Dispatch doesn’t know that provider.'))
    next.provider = changes.provider
    next.model = AI_PROVIDERS[changes.provider].model ?? null
    next.quick = AI_PROVIDERS[changes.provider].quick ?? null
    delete next.url
  }
  for (const field of (['model', 'quick', 'url', 'style'] as const)) if (typeof changes[field] === 'string') next[field] = changes[field].trim()
  if (Array.isArray(changes.left)) next.left = changes.left.map(String)
  if (key !== undefined || next.url !== before.url) lists.clear()
  updateSettings({ ai: next })
  if (typeof key === 'string' && next.provider) keepKey(secretId(next.provider), key)
  return state()
}

export function allow(accountId?: string) {
  const why = readiness()
  if (why) throw refusal(409, why)
  if (accountId && config().left?.includes(accountId)) {
    const email = findAccount(accountId)?.email ?? t('This account')
    throw refusal(409, t('{account} is left out of AI in Settings → AI.', { account: email }))
  }
}

export const readable = () => listAccounts().filter((account) => !config().left?.includes(account.id))

export function ownerOf(items: { accountId: string }[]) {
  for (const id of new Set(items.map((item) => String(item.accountId)))) allow(id)
  return findAccount(items[0].accountId) ?? readable()[0] ?? { id: '', email: '' }
}

export async function* ask({ system, prompt, feature, quick = false, maxTokens = 16000 }: { system: string; prompt: string; feature: string; quick?: boolean; maxTokens?: number }, signal?: AbortSignal) {
  allow()
  const c = await modelFor(quick)
  const started = Date.now()
  let usage = null
  try {
    for await (const part of STREAMS[c.provider]({ ...c, base: baseFor(c), key: keyOf(c.provider) }, { system, prompt, maxTokens }, signal)) {
      if (part.usage) usage = part.usage
      else if (part.text) yield part.text
    }
  } finally {
    if (usage) count(c, usage)
    log.info(`ai: ${feature}`, { provider: c.provider, model: c.model, input: usage?.input, output: usage?.output, ms: Date.now() - started, ...(signal?.aborted && { stopped: true }) })
  }
}

async function modelFor(quick: boolean) {
  const settled = config() as AiConfig & { provider: AiProvider; model: string }
  return { ...settled, model: await resolve(settled, (quick && settled.quick?.trim()) || settled.model) }
}

export async function costFor(tokens: Tokens, quick = false) {
  allow()
  return costOf(await modelFor(quick), tokens)
}

function count({ provider, url, model }: AiConfig & { model: string }, { input = 0, output = 0 }: Partial<Tokens>) {
  const c = config()
  const usage = c.usage ?? {}
  const monthUse = usage[thisMonth()] ?? { input: 0, output: 0 }
  const before = monthUse.models?.[model] ?? { input: 0, output: 0, cost: 0 }
  const cost = costOf({ provider, url, model }, { input, output })
  const modelUse = { input: before.input + input, output: before.output + output, cost: cost === null || before.cost === null ? null : before.cost + cost }
  updateSettings({ ai: { ...c, usage: { ...usage, [thisMonth()]: { input: monthUse.input + input, output: monthUse.output + output, models: { ...monthUse.models, [model]: modelUse } } } } })
}

export function costOf({ provider, url, model }: Pick<AiConfig, 'provider' | 'url'> & { model: string }, { input, output }: Tokens) {
  if (provider === 'other') return url && isLoopback(hostIn(url) ?? '') ? 0 : null
  if (provider !== 'anthropic') return null
  const price = PRICES[model.replace(/-\d{8}$/, '')]
  if (!price) return null
  const [sent, written] = price[2] && input > price[2].over ? price[2].price : price
  return (input * sent + output * written) / 1e6
}

export async function answer(request: Parameters<typeof ask>[0], signal?: AbortSignal) {
  let text = ''
  for await (const part of ask(request, signal)) text += part
  return text
}

export async function models() {
  const c = config()
  const listing = await listed(c, true)
  // OpenAI and other servers list in no useful order.
  return c.provider === 'openai' || c.provider === 'other' ? listing.map((m) => m.id).sort() : listing.map((m) => m.id)
}

export function catalog() {
  const c = config()
  const listing = lists.last(listKey(c)) ?? []
  const families = Object.keys(c.provider ? AI_PROVIDERS[c.provider].families : {}).flatMap((name) => {
    const id = newest(listing, name)?.id
    return id ? [{ name, id }] : []
  })
  return { names: (Object.fromEntries(listing.filter((m) => m.name).map((m) => [m.id, m.name])) as Record<string, string>), families, resolved: { model: known(c, c.model), quick: known(c, c.quick) } }
}

const MODEL_LIST_FRESH_FOR = 6 * HOUR_MS
const lists = expiring<string, Listed[]>(MODEL_LIST_FRESH_FOR, { stale: true })
const listKey = (c: AiConfig) => `${c.provider} ${baseFor(c)}`

async function listed(c: AiConfig, fresh = false): Promise<Listed[]> {
  if (!c.provider || !AI_PROVIDERS[c.provider]) throw new Error(t('Pick a provider first.'))
  const key = keyOf(c.provider)
  if (c.provider !== 'other' && !key) throw new Error(t('Add your {name} key first.', { name: AI_PROVIDERS[c.provider].name }))
  const kept = lists.get(listKey(c))
  if (kept && !fresh) return kept
  const base = baseFor(c)
  let found: Listed[]
  if (c.provider === 'anthropic') {
    found = []
    try {
      for await (const model of anthropic(key, c.url).models.list()) found.push({ id: model.id, name: model.display_name, created: Date.parse(model.created_at) || 0 })
    } catch (error) {
      throw anthropicError(error, base)
    }
  } else if (c.provider === 'gemini') {
    const response = await reach(asked(c.provider), base, `${base}/models?pageSize=1000`, { headers: headers(c.provider, key) })
    if (!response.ok) throw await refused(asked(c.provider), response)
    const data: { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] } = await response.json()
    found = (data.models ?? []).filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => ({ id: m.name.replace(/^models\//, ''), name: m.displayName, created: 0 }))
  } else {
    found = (await listModels(asked(c.provider), base, key)).map((m) => ({ id: m.id, created: (m.created ?? 0) * SECOND_MS }))
  }
  found.sort(newer)
  lists.set(listKey(c), found)
  return found
}

function newer(a: Listed, b: Listed) {
  if (a.created !== b.created && a.created && b.created) return b.created - a.created
  const [va, vb] = [versionOf(a.id), versionOf(b.id)]
  for (let i = 0; i < Math.max(va.length, vb.length); i++) if ((va[i] ?? -1) !== (vb[i] ?? -1)) return (vb[i] ?? -1) - (va[i] ?? -1)
  return wordsOf(a.id).length - wordsOf(b.id).length
}

const versionOf = (id: string) => (id.match(/\d+/g) ?? []).filter((n) => n.length < 6).map(Number)
const wordsOf = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const NOT_PLAIN_TEXT_MODEL = /preview|exp|image|audio|tts|embed|vision|realtime|transcri|search|live|computer|codex|instruct|moderation|whisper|dall-?e|guard/

function newest(listing: Listed[], name: string) {
  const words = wordsOf(name)
  if (!words.length) return null
  const has = (m: Listed) => {
    const all = [...wordsOf(m.id), ...wordsOf(m.name ?? '')]
    return words.every((w) => all.includes(w))
  }
  const matching = listing.filter(has)
  return matching.find((m) => !NOT_PLAIN_TEXT_MODEL.test(m.id)) ?? matching[0] ?? null
}

const isFamily = (name: string) => /\s/.test(name.trim()) || !/\d/.test(name)

async function resolve(c: AiConfig, name: string) {
  if (!name || !isFamily(name)) return name
  const listing = await listed(c).catch(() => [])
  if (listing.some((m) => m.id === name)) return name
  return newest(listing, name)?.id ?? fallbackOf(c, name) ?? name
}

function known(c: AiConfig, name: string | null | undefined) {
  if (!name || !isFamily(name)) return null
  const listing = lists.last(listKey(c)) ?? []
  if (listing.some((m) => m.id === name)) return null
  return newest(listing, name)?.id ?? fallbackOf(c, name)
}

const fallbackOf = (c: AiConfig, name: string) => Object.entries(c.provider ? AI_PROVIDERS[c.provider].families : {}).find(([family]) => wordsOf(family).join(' ') === wordsOf(name).filter((w) => w !== 'claude').join(' '))?.[1] ?? null

export type Asking = AiConfig & { provider: AiProvider; model: string; base: string; key: string | null }
export type Prompt = { system: string; prompt: string; maxTokens: number }
export type Stream = (c: Asking, request: Prompt, signal?: AbortSignal) => AsyncGenerator<{ text?: string; usage?: Tokens }>

const anthropic = (key: string | null, url?: string) => new Anthropic({ apiKey: key, ...(url?.trim() && { baseURL: url.trim() }), maxRetries: 0 })

const TAKES_EFFORT = /^claude-(opus|sonnet|haiku|fable)-5/
const FALLS_BACK = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5-1)$/

const STREAMS: Record<AiProvider, Stream> = {
  async *anthropic({ model, key, url, base }, { system, prompt, maxTokens }, signal) {
    const fallback = FALLS_BACK.test(model) && !url?.trim()
    const request: Anthropic.Beta.Messages.MessageCreateParams = {
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: prompt }],
      // Low effort so text starts sooner.
      ...(TAKES_EFFORT.test(model) && { output_config: { effort: 'low' } }),
      ...(fallback && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
    }
    try {
      const stream = anthropic(key, url).beta.messages.stream(request, { signal })
      for await (const event of stream) if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield { text: event.delta.text }
      const message = await stream.finalMessage()
      yield { usage: { input: message.usage.input_tokens, output: message.usage.output_tokens } }
      if (message.stop_reason === 'refusal') throw new Error(t('The model declined to write this.'))
    } catch (error) {
      throw anthropicError(error, base)
    }
  },

  async *openai(c, request, signal) {
    yield* chat(c, request, signal)
  },

  async *other(c, request, signal) {
    yield* chat(c, request, signal)
  },

  async *gemini({ provider, base, model, key }, { system, prompt, maxTokens }, signal) {
    const response = await reach(asked(provider), base, `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      signal,
      headers: { ...headers(provider, key), 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      }),
    })
    if (!response.ok) throw await refused(asked(provider), response)
    let usage = null
    for await (const data of eventData(response.body as ReadableStream<Uint8Array>)) {
      const part: { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } } = JSON.parse(data)
      const text = (part.candidates?.[0]?.content?.parts ?? []).map((p) => (p.thought ? '' : (p.text ?? ''))).join('')
      if (text) yield { text }
      if (part.usageMetadata) usage = { input: part.usageMetadata.promptTokenCount ?? 0, output: part.usageMetadata.candidatesTokenCount ?? 0 }
    }
    if (usage) yield { usage }
  },
}

async function* chat({ provider, base, model, key }: Asking, { system, prompt, maxTokens }: Prompt, signal?: AbortSignal): ReturnType<Stream> {
  const response = await reach(asked(provider), base, `${base}/chat/completions`, {
    method: 'POST',
    signal,
    headers: { ...headers(provider, key), 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt },
      ],
    }),
  })
  if (!response.ok) throw await refused(asked(provider), response)
  for await (const data of eventData(response.body as ReadableStream<Uint8Array>)) {
    if (data === '[DONE]') break
    const part = JSON.parse(data)
    const text = part.choices?.[0]?.delta?.content
    if (text) yield { text }
    if (part.usage) yield { usage: { input: part.usage.prompt_tokens ?? 0, output: part.usage.completion_tokens ?? 0 } }
  }
}

const headers = (provider: AiProvider, key: string | null): Record<string, string> => (key && provider === 'gemini' ? { 'x-goog-api-key': key } : bearer(key))

const asked = (provider: AiProvider) => ({ id: provider, name: AI_PROVIDERS[provider].name, own: AI_PROVIDERS[provider].url })

function anthropicError(error: unknown, base: string) {
  if (error instanceof Anthropic.APIUserAbortError) return error
  if (error instanceof Anthropic.APIConnectionError) return unanswered(asked('anthropic'), base)
  if (error instanceof Anthropic.APIError) return refusedWith(asked('anthropic'), error.status ?? 0, (error.error as { error?: { message?: string } })?.error?.message ?? '')
  return error
}
