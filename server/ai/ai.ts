import Anthropic from '@anthropic-ai/sdk'
import { getSecret, hasSecret, removeSecret, setSecret } from '../secrets.ts'
import { listAccounts } from '../accounts/accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import * as log from '../log.ts'
import { computer } from '../system.ts'
import { phrase, t } from '../words.ts'

/*
 * A language model, with the user's own key: Anthropic's, OpenAI's, Google's, or any server that speaks OpenAI's API, such as
 * Ollama or LM Studio on this Mac. There is no Dispatch server in between; requests go from here to the provider picked.
 * Settings → AI keeps { on, provider, model, quick (a cheaper model for summaries and search, else `model`), url, style,
 * left: [account IDs never sent], usage: { 'YYYY-MM': { input, output, models: { [model]: { input, output, cost } } } } }
 * as `ai` in the settings, and the key apart, sealed as accounts' secrets are, as `ai:<provider>`. A model may be named as
 * people say it, "Opus", standing for the newest the provider lists (`resolve`). AI.md has the design.
 */

export type AiProvider = import('../api/ai.js').AiProvider
export type AiState = import('../api/ai.js').AiState
export type Tokens = { input: number; output: number }
export type ModelUse = Tokens & { cost: number | null }
export type MonthUse = Tokens & { models?: Record<string, ModelUse> }
export type AiConfig = { on?: boolean; provider?: AiProvider; model?: string | null; quick?: string | null; url?: string; style?: string; left?: string[]; usage?: Record<string, MonthUse> }
export type Provider = { name: string; url?: string; model?: string; quick?: string; families: Record<string, string | null> }
/** A model as the provider lists it.
 */
export type Listed = { id: string; name?: string; created: number }

// `families` are the names a model may be given that stand for the newest of each, suggested in Settings, and for
// Anthropic what each stands for when the list of models can't be had.
export const PROVIDERS: Record<AiProvider, Provider> = {
  anthropic: { name: 'Anthropic', model: 'Sonnet', quick: 'Haiku', families: { Opus: 'claude-opus-5-5', Sonnet: 'claude-sonnet-5-5', Haiku: 'claude-haiku-5-5', Fable: 'claude-fable-5-1' } },
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', families: {} },
  gemini: { name: 'Google', url: 'https://generativelanguage.googleapis.com/v1beta', families: { Pro: null, Flash: null, 'Flash-Lite': null } },
  other: { name: phrase('the server'), families: {} },
}

/**
 * Anthropic's list prices, in dollars per million tokens sent and written, as of October 2026; Haiku 5.5's go up for a
 * prompt over 100,000 tokens. Other providers' prices aren't kept here, so their use is counted in tokens alone, and a
 * server on this computer costs nothing.
 */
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

const config = (): AiConfig => settings().ai ?? {}
const secretId = (provider: AiProvider) => `ai:${provider}`
const month = () => new Date().toISOString().slice(0, 7)

function keyOf(provider: AiProvider) {
  if (!hasSecret(secretId(provider))) return null
  return getSecret(secretId(provider))
}

/**
 * Where the provider is: its own address, or for another server the one given.
 */
const baseOf = ({ provider, url }: Pick<AiConfig, 'provider' | 'url'>) => (url?.trim() || (provider && PROVIDERS[provider]?.url) || '').replace(/\/+$/, '')

/** Whether AI can be asked: on, with a provider, a model, and a key or, for another server, its address. */
function readiness(c = config()) {
  if (!c.on) return t('AI is off. Settings → AI turns it on.')
  if (!c.provider || !PROVIDERS[c.provider]) return t('Pick a provider in Settings → AI.')
  if (c.provider === 'other' && !c.url?.trim()) return t('Settings → AI needs the address of the server.')
  if (c.provider !== 'other' && !hasSecret(secretId(c.provider))) return t('Settings → AI needs your {name} key.', { name: PROVIDERS[c.provider].name })
  if (!c.model?.trim()) return t('Pick a model in Settings → AI.')
  return null
}

/** What Settings → AI shows: never the key, only its last four characters. */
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
    key: key ? key.slice(-4) : null,
    ready: readiness(c) === null,
    resolved: { model: known(c, c.model), quick: known(c, c.quick) },
    usage: usageOf(c.usage?.[month()]),
  }
}

/**
 * The month's use: tokens in all and by model, newest model first, and what it comes to at list prices, `cost` null where
 * a model's price isn't known; `priced` says whether every model's is.
 */
function usageOf(used: Partial<MonthUse> = {}): AiState['usage'] {
  const models: AiState['usage']['models'] = Object.entries(used.models ?? {}).map(([model, m]) => ({ model, input: m.input, output: m.output, cost: m.cost ?? null }))
  // Use counted before it was counted by model has no model, and no price.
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

/**
 * Changes Settings → AI. `key` is kept for the provider picked, or, empty, removed. Another provider brings its own key, if
 * one was saved for it, and its default model.
 */
export function change({ key, ...changes }: import('../api/ai.js').AiChanges) {
  const before = config()
  const next = { ...before }
  if (typeof changes.on === 'boolean') next.on = changes.on
  if (changes.provider !== undefined && changes.provider !== before.provider) {
    if (!changes.provider || !Object.hasOwn(PROVIDERS, changes.provider)) throw new Error(t('Dispatch doesn’t know that provider.'))
    next.provider = changes.provider
    next.model = PROVIDERS[changes.provider].model ?? null
    next.quick = PROVIDERS[changes.provider].quick ?? null
  }
  for (const field of (['model', 'quick', 'url', 'style'] as const)) if (typeof changes[field] === 'string') next[field] = changes[field].trim()
  if (Array.isArray(changes.left)) next.left = changes.left.map(String)
  // Another key or address may list other models.
  if (key !== undefined || next.url !== before.url) lists.clear()
  updateSettings({ ai: next })
  if (typeof key === 'string' && next.provider) {
    if (key.trim()) setSecret(secretId(next.provider), key.trim())
    else removeSecret(secretId(next.provider))
  }
  return state()
}

/**
 * Throws, in words for the user, unless AI may be asked about mail from `accountId`.
 */
export function allow(accountId?: string) {
  const why = readiness()
  if (why) throw Object.assign(new Error(why), { status: 409 })
  if (accountId && config().left?.includes(accountId)) {
    const email = listAccounts().find((a) => a.id === accountId)?.email ?? t('This account')
    throw Object.assign(new Error(t('{account} is left out of AI in Settings → AI.', { account: email })), { status: 409 })
  }
}

/**
 * Asks the model, with `system` and the user's `prompt`, and gives its text as it comes; with `quick`, the quick model, if
 * there is one. `feature` names what asked, for the log, which says which provider, model and how many tokens, never what
 * went or came back. `signal` stops it.
 */
export async function* ask({ system, prompt, feature, quick = false, maxTokens = 16000 }: { system: string; prompt: string; feature: string; quick?: boolean; maxTokens?: number }, signal?: AbortSignal) {
  allow()
  const settled = (config() as AiConfig & { provider: AiProvider, model: string })
  const c = { ...settled, model: await resolve(settled, (quick && settled.quick?.trim()) || settled.model) }
  const started = Date.now()
  let usage = null
  try {
    for await (const part of STREAMS[c.provider]({ ...c, base: baseOf(c), key: keyOf(c.provider) }, { system, prompt, maxTokens }, signal)) {
      if (part.usage) usage = part.usage
      else if (part.text) yield part.text
    }
  } finally {
    if (usage) count(c, usage)
    log.info(`ai: ${feature}`, { provider: c.provider, model: c.model, input: usage?.input, output: usage?.output, ms: Date.now() - started, ...(signal?.aborted && { stopped: true }) })
  }
}

/**
 * Counts a request's tokens in the month's use, by the model that answered, with what they cost where that is known.
 */
function count({ provider, url, model }: AiConfig & { model: string }, { input = 0, output = 0 }: Partial<Tokens>) {
  const c = config()
  const usage = c.usage ?? {}
  const now = usage[month()] ?? { input: 0, output: 0 }
  const was = now.models?.[model] ?? { input: 0, output: 0, cost: 0 }
  const cost = costOf({ provider, url, model }, { input, output })
  const by = { input: was.input + input, output: was.output + output, cost: cost === null || was.cost === null ? null : was.cost + cost }
  updateSettings({ ai: { ...c, usage: { ...usage, [month()]: { input: now.input + input, output: now.output + output, models: { ...now.models, [model]: by } } } } })
}

/**
 * What a request cost at list prices, in dollars: nothing on this computer, Anthropic's by its prices, else null.
 */
export function costOf({ provider, url, model }: Pick<AiConfig, 'provider' | 'url'> & { model: string }, { input, output }: Tokens) {
  if (provider === 'other') return url && onThisComputer(url) ? 0 : null
  if (provider !== 'anthropic') return null
  const price = PRICES[model.replace(/-\d{8}$/, '')]
  if (!price) return null
  const [sent, written] = price[2] && input > price[2].over ? price[2].price : price
  return (input * sent + output * written) / 1e6
}

const onThisComputer = (url: string) => {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)
  } catch {
    return false
  }
}

/**
 * All the text `ask` gives, at once.
 */
export async function answer(request: Parameters<typeof ask>[0], signal?: AbortSignal) {
  let text = ''
  for await (const part of ask(request, signal)) text += part
  return text
}

/** The models the key may use, asked for afresh, which shows that it works: their IDs, or an error in words for the user. */
export async function models() {
  const c = config()
  const listing = await listed(c, true)
  // Other servers' are given in alphabetical order, the others' newest first.
  return c.provider === 'openai' || c.provider === 'other' ? listing.map((m) => m.id).sort() : listing.map((m) => m.id)
}

/**
 * What Settings → AI offers to pick from, once `models` has listed them: each model with its name, if it has one, and the
 * provider's families that stand for one of them, with the model each stands for now.
 */
export function catalog() {
  const c = config()
  const listing = lists.get(listKey(c))?.models ?? []
  const families = Object.keys(c.provider ? PROVIDERS[c.provider].families : {}).flatMap((name) => {
    const id = newest(listing, name)?.id
    return id ? [{ name, id }] : []
  })
  return { names: (Object.fromEntries(listing.filter((m) => m.name).map((m) => [m.id, m.name])) as Record<string, string>), families, resolved: { model: known(c, c.model), quick: known(c, c.quick) } }
}

// The models each provider lists, newest first, kept for a few hours.
const lists: Map<string, { at: number; models: Listed[] }> = new Map()
const LISTED_FOR = 6 * 60 * 60 * 1000
const listKey = (c: AiConfig) => `${c.provider} ${baseOf(c)}`

async function listed(c: AiConfig, fresh = false): Promise<Listed[]> {
  if (!c.provider || !PROVIDERS[c.provider]) throw new Error(t('Pick a provider first.'))
  const key = keyOf(c.provider)
  if (c.provider !== 'other' && !key) throw new Error(t('Add your {name} key first.', { name: PROVIDERS[c.provider].name }))
  const kept = lists.get(listKey(c))
  if (kept && !fresh && Date.now() - kept.at < LISTED_FOR) return kept.models
  const base = baseOf(c)
  let found: Listed[]
  if (c.provider === 'anthropic') {
    found = []
    try {
      for await (const model of anthropic(key, c.url).models.list()) found.push({ id: model.id, name: model.display_name, created: Date.parse(model.created_at) || 0 })
    } catch (error) {
      throw anthropicError(error)
    }
  } else {
    const response = await reach(c.provider, base, c.provider === 'gemini' ? `${base}/models?pageSize=1000` : `${base}/models`, { headers: headers(c.provider, key) })
    if (!response.ok) throw await refused(c.provider, response)
    const data: { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[]; data?: { id: string; created?: number }[] } = await response.json()
    found =
      c.provider === 'gemini'
        ? (data.models ?? []).filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => ({ id: m.name.replace(/^models\//, ''), name: m.displayName, created: 0 }))
        : (data.data ?? []).map((m) => ({ id: m.id, created: (m.created ?? 0) * 1000 }))
  }
  found.sort(newer)
  lists.set(listKey(c), { at: Date.now(), models: found })
  return found
}

/**
 * Newest first: by when it was made, where the provider says, else by the version in its ID; plainer IDs first.
 */
function newer(a: Listed, b: Listed) {
  if (a.created !== b.created && a.created && b.created) return b.created - a.created
  const [va, vb] = [versionOf(a.id), versionOf(b.id)]
  for (let i = 0; i < Math.max(va.length, vb.length); i++) if ((va[i] ?? -1) !== (vb[i] ?? -1)) return (vb[i] ?? -1) - (va[i] ?? -1)
  return wordsOf(a.id).length - wordsOf(b.id).length
}

// The numbers of a model's version, leaving out dates; and the words of a name, as "Claude Opus 5.5" or claude-opus-5-5.
const versionOf = (id: string) => (id.match(/\d+/g) ?? []).filter((n) => n.length < 6).map(Number)
const wordsOf = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
// Models that do something else than write text, or aren't meant to last, which a family stands for only if nothing else is in it.
const SPECIAL = /preview|exp|image|audio|tts|embed|vision|realtime|transcri|search|live|computer|codex|instruct|moderation|whisper|dall-?e|guard/

/**
 * The newest model `name` may stand for: one whose ID or name has every word of it.
 */
function newest(listing: Listed[], name: string) {
  const words = wordsOf(name)
  if (!words.length) return null
  const has = (m: Listed) => {
    const all = [...wordsOf(m.id), ...wordsOf(m.name ?? '')]
    return words.every((w) => all.includes(w))
  }
  const matching = listing.filter(has)
  return matching.find((m) => !SPECIAL.test(m.id)) ?? matching[0] ?? null
}

/**
 * Whether a model is named as people say it, "Opus" or "Claude Opus", rather than by its ID, "claude-opus-5-5".
 */
const isFamily = (name: string) => /\s/.test(name.trim()) || !/\d/.test(name)

/**
 * The model to ask for `name`: itself when it is an ID or listed as it is, else the newest it stands for.
 */
async function resolve(c: AiConfig, name: string) {
  if (!name || !isFamily(name)) return name
  const listing = await listed(c).catch(() => [])
  if (listing.some((m) => m.id === name)) return name
  return newest(listing, name)?.id ?? fallbackOf(c, name) ?? name
}

/**
 * What `name` stands for, as far as is known without asking the provider; null if it is an ID.
 */
function known(c: AiConfig, name: string | null | undefined) {
  if (!name || !isFamily(name)) return null
  const listing = lists.get(listKey(c))?.models ?? []
  if (listing.some((m) => m.id === name)) return null
  return newest(listing, name)?.id ?? fallbackOf(c, name)
}

const fallbackOf = (c: AiConfig, name: string) => Object.entries(c.provider ? PROVIDERS[c.provider].families : {}).find(([family]) => wordsOf(family).join(' ') === wordsOf(name).filter((w) => w !== 'claude').join(' '))?.[1] ?? null

// The providers' streams, each giving { text } as it comes and { usage } at the end.

export type Asking = AiConfig & { provider: AiProvider; model: string; base: string; key: string | null }
export type Prompt = { system: string; prompt: string; maxTokens: number }
export type Stream = (c: Asking, request: Prompt, signal?: AbortSignal) => AsyncGenerator<{ text?: string; usage?: Tokens }>

const anthropic = (key: string | null, url?: string) => new Anthropic({ apiKey: key, ...(url?.trim() && { baseURL: url.trim() }), maxRetries: 1 })

// Models that take an effort, which writing keeps low so text starts soon; and those whose refusals another model may take
// over on Anthropic's own API (fallbacks: "default").
const TAKES_EFFORT = /^claude-(opus|sonnet|haiku|fable)-5/
const FALLS_BACK = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5-1)$/

const STREAMS: Record<AiProvider, Stream> = {
  async *anthropic({ model, key, url }, { system, prompt, maxTokens }, signal) {
    const fallback = FALLS_BACK.test(model) && !url?.trim()
    const request: Anthropic.Beta.Messages.MessageCreateParams = {
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: prompt }],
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
      throw anthropicError(error)
    }
  },

  async *openai(c, request, signal) {
    yield* chat(c, request, signal)
  },

  async *other(c, request, signal) {
    yield* chat(c, request, signal)
  },

  async *gemini({ provider, base, model, key }, { system, prompt, maxTokens }, signal) {
    const response = await reach(provider, base, `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      signal,
      headers: { ...headers(provider, key), 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      }),
    })
    if (!response.ok) throw await refused(provider, response)
    let usage = null
    for await (const data of events(response)) {
      const part: { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } } = JSON.parse(data)
      const text = (part.candidates?.[0]?.content?.parts ?? []).map((p) => (p.thought ? '' : (p.text ?? ''))).join('')
      if (text) yield { text }
      if (part.usageMetadata) usage = { input: part.usageMetadata.promptTokenCount ?? 0, output: part.usageMetadata.candidatesTokenCount ?? 0 }
    }
    if (usage) yield { usage }
  },
}

/**
 * OpenAI's Chat Completions, which Ollama, LM Studio, OpenRouter and Azure speak too.
 */
async function* chat({ provider, base, model, key }: Asking, { system, prompt, maxTokens }: Prompt, signal?: AbortSignal): ReturnType<Stream> {
  const response = await reach(provider, base, `${base}/chat/completions`, {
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
  if (!response.ok) throw await refused(provider, response)
  for await (const data of events(response)) {
    if (data === '[DONE]') break
    const part = JSON.parse(data)
    const text = part.choices?.[0]?.delta?.content
    if (text) yield { text }
    if (part.usage) yield { usage: { input: part.usage.prompt_tokens ?? 0, output: part.usage.completion_tokens ?? 0 } }
  }
}

const headers = (provider: AiProvider, key: string | null): Record<string, string> => (!key ? {} : provider === 'gemini' ? { 'x-goog-api-key': key } : { authorization: `Bearer ${key}` })

/**
 * The `data:` lines of a stream of server-sent events.
 */
async function* events(response: Response) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of (response.body as ReadableStream<Uint8Array>)) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) if (line.startsWith('data:') && line.slice(5).trim()) yield line.slice(5).trim()
  }
}

/**
 * fetch, saying in words when the provider cannot be reached at all.
 */
async function reach(provider: AiProvider, base: string, url: string, init: RequestInit) {
  try {
    return await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new Error(provider === 'other' ? t('Nothing answers at {address}. Is the server running?', { address: base }) : computer(t('{name} can’t be reached. Is this Mac online?', { name: PROVIDERS[provider].name })))
  }
}

/**
 * What a provider's refusal means, in words for the user.
 */
async function refused(provider: AiProvider, response: Response) {
  const name = t(PROVIDERS[provider].name)
  const body = await response.json().catch(() => ({}))
  const said = body.error?.message ?? (typeof body.error === 'string' ? body.error : '')
  if (response.status === 401 || (response.status === 403 && provider !== 'gemini') || /api key not valid/i.test(said)) return new Error(t('{name} didn’t accept the key.', { name: capital(name) }))
  if (response.status === 429) return new Error(t('{name} says to slow down, or the key has no credit left.', { name: capital(name) }) + (said ? ` (${said})` : ''))
  if (response.status === 404) return new Error(t('{name} doesn’t know that model.', { name: capital(name) }) + (said ? ` (${said})` : ''))
  return new Error(said ? t('{name} answered {status}: {said}', { name: capital(name), status: response.status, said }) : t('{name} answered {status}.', { name: capital(name), status: response.status }))
}

function anthropicError(error: unknown) {
  if (error instanceof Anthropic.APIUserAbortError) return error
  if (error instanceof Anthropic.AuthenticationError) return new Error(t('Anthropic didn’t accept the key.'))
  if (error instanceof Anthropic.PermissionDeniedError) return new Error(t('Anthropic didn’t allow this key: {error}', { error: (error.error as any)?.error?.message ?? error.message }))
  if (error instanceof Anthropic.NotFoundError) return new Error(t('Anthropic doesn’t know that model.'))
  if (error instanceof Anthropic.RateLimitError) return new Error(t('Anthropic says to slow down. Try again in a moment.'))
  if (error instanceof Anthropic.APIConnectionError) return new Error(computer(t('{name} can’t be reached. Is this Mac online?', { name: 'Anthropic' })))
  if (error instanceof Anthropic.APIError) return new Error(t('Anthropic: {error}', { error: error.error?.error?.message ?? error.message }))
  return error
}

const capital = (text: string) => text[0].toUpperCase() + text.slice(1)
