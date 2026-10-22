import Anthropic from '@anthropic-ai/sdk'
import { getSecret, hasSecret, listAccounts, removeSecret, setSecret, settings, updateSettings } from './accounts.js'
import * as log from './log.js'
import { here } from './system.js'

/*
 * A language model, with the user's own key: Anthropic's, OpenAI's, Google's, or any server that speaks OpenAI's API, such as
 * Ollama or LM Studio on this Mac. There is no Dispatch server in between; requests go from here to the provider picked.
 * Settings → AI keeps { on, provider, model, quick (a cheaper model for summaries and search, else `model`), url, style,
 * left: [account IDs never sent], usage: { 'YYYY-MM': { input, output } } }
 * as `ai` in the settings, and the key apart, sealed as accounts' secrets are, as `ai:<provider>`. AI.md has the design.
 */

export const PROVIDERS = {
  anthropic: { name: 'Anthropic', model: 'claude-opus-5-5', quick: 'claude-haiku-5-5' },
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1' },
  gemini: { name: 'Google', url: 'https://generativelanguage.googleapis.com/v1beta' },
  other: { name: 'the server' },
}

const config = () => settings().ai ?? {}
const secretId = (provider) => `ai:${provider}`
const month = () => new Date().toISOString().slice(0, 7)

function keyOf(provider) {
  if (!hasSecret(secretId(provider))) return null
  return getSecret(secretId(provider))
}

/** Where the provider is: its own address, or for another server the one given. */
const baseOf = ({ provider, url }) => (url?.trim() || PROVIDERS[provider]?.url || '').replace(/\/+$/, '')

/** Whether AI can be asked: on, with a provider, a model, and a key or, for another server, its address. */
function readiness(c = config()) {
  if (!c.on) return 'AI is off. Settings → AI turns it on.'
  if (!PROVIDERS[c.provider]) return 'Pick a provider in Settings → AI.'
  if (c.provider === 'other' && !c.url?.trim()) return 'Settings → AI needs the address of the server.'
  if (c.provider !== 'other' && !hasSecret(secretId(c.provider))) return `Settings → AI needs your ${PROVIDERS[c.provider].name} key.`
  if (!c.model?.trim()) return 'Pick a model in Settings → AI.'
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
    usage: c.usage?.[month()] ?? { input: 0, output: 0 },
  }
}

/**
 * Changes Settings → AI. `key` is kept for the provider picked, or, empty, removed. Another provider brings its own key, if
 * one was saved for it, and its default model.
 */
export function change({ key, ...changes }) {
  const before = config()
  const next = { ...before }
  if (typeof changes.on === 'boolean') next.on = changes.on
  if (changes.provider !== undefined && changes.provider !== before.provider) {
    if (!PROVIDERS[changes.provider]) throw new Error('Dispatch doesn’t know that provider.')
    next.provider = changes.provider
    next.model = PROVIDERS[changes.provider].model ?? null
    next.quick = PROVIDERS[changes.provider].quick ?? null
  }
  for (const field of ['model', 'quick', 'url', 'style']) if (typeof changes[field] === 'string') next[field] = changes[field].trim()
  if (Array.isArray(changes.left)) next.left = changes.left.map(String)
  updateSettings({ ai: next })
  if (typeof key === 'string' && next.provider) {
    if (key.trim()) setSecret(secretId(next.provider), key.trim())
    else removeSecret(secretId(next.provider))
  }
  return state()
}

/** Throws, in words for the user, unless AI may be asked about mail from `accountId`. */
export function allow(accountId) {
  const why = readiness()
  if (why) throw Object.assign(new Error(why), { status: 409 })
  if (accountId && config().left?.includes(accountId)) {
    const email = listAccounts().find((a) => a.id === accountId)?.email ?? 'This account'
    throw Object.assign(new Error(`${email} is left out of AI in Settings → AI.`), { status: 409 })
  }
}

/**
 * Asks the model, with `system` and the user's `prompt`, and gives its text as it comes; with `quick`, the quick model, if
 * there is one. `feature` names what asked, for the log, which says which provider, model and how many tokens, never what
 * went or came back. `signal` stops it.
 */
export async function* ask({ system, prompt, feature, quick = false, maxTokens = 16000 }, signal) {
  allow()
  const settled = config()
  const c = { ...settled, model: (quick && settled.quick?.trim()) || settled.model }
  const started = Date.now()
  let usage = null
  try {
    for await (const part of STREAMS[c.provider]({ ...c, base: baseOf(c), key: keyOf(c.provider) }, { system, prompt, maxTokens }, signal)) {
      if (part.usage) usage = part.usage
      else if (part.text) yield part.text
    }
  } finally {
    if (usage) count(usage)
    log.info(`ai: ${feature}`, { provider: c.provider, model: c.model, input: usage?.input, output: usage?.output, ms: Date.now() - started, ...(signal?.aborted && { stopped: true }) })
  }
}

function count({ input = 0, output = 0 }) {
  const c = config()
  const usage = c.usage ?? {}
  const now = usage[month()] ?? { input: 0, output: 0 }
  updateSettings({ ai: { ...c, usage: { ...usage, [month()]: { input: now.input + input, output: now.output + output } } } })
}

/** All the text `ask` gives, at once. */
export async function answer(request, signal) {
  let text = ''
  for await (const part of ask(request, signal)) text += part
  return text
}

/** The models the key may use, which shows that it works: { models } or an error in words for the user. */
export async function models() {
  const c = config()
  if (!PROVIDERS[c.provider]) throw new Error('Pick a provider first.')
  const key = keyOf(c.provider)
  if (c.provider !== 'other' && !key) throw new Error(`Add your ${PROVIDERS[c.provider].name} key first.`)
  const base = baseOf(c)
  if (c.provider === 'anthropic') {
    const ids = []
    try {
      for await (const model of anthropic(key, c.url).models.list()) ids.push(model.id)
    } catch (error) {
      throw anthropicError(error)
    }
    return ids
  }
  const response = await reach(c.provider, base, c.provider === 'gemini' ? `${base}/models?pageSize=1000` : `${base}/models`, { headers: headers(c.provider, key) })
  if (!response.ok) throw await refused(c.provider, response)
  const data = await response.json()
  if (c.provider === 'gemini')
    return (data.models ?? []).filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => m.name.replace(/^models\//, ''))
  return (data.data ?? []).map((m) => m.id).sort()
}

// The providers' streams, each giving { text } as it comes and { usage } at the end.

const anthropic = (key, url) => new Anthropic({ apiKey: key, ...(url?.trim() && { baseURL: url.trim() }), maxRetries: 1 })

// Models that take an effort, which writing keeps low so text starts soon; and those whose refusals another model may take
// over on Anthropic's own API (fallbacks: "default").
const TAKES_EFFORT = /^claude-(opus|sonnet|haiku|fable)-5/
const FALLS_BACK = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5-1)$/

const STREAMS = {
  async *anthropic({ model, key, url }, { system, prompt, maxTokens }, signal) {
    const fallback = FALLS_BACK.test(model) && !url?.trim()
    const request = {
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
      if (message.stop_reason === 'refusal') throw new Error('The model declined to write this.')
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
      const part = JSON.parse(data)
      const text = (part.candidates?.[0]?.content?.parts ?? []).map((p) => (p.thought ? '' : (p.text ?? ''))).join('')
      if (text) yield { text }
      if (part.usageMetadata) usage = { input: part.usageMetadata.promptTokenCount ?? 0, output: part.usageMetadata.candidatesTokenCount ?? 0 }
    }
    if (usage) yield { usage }
  },
}

/** OpenAI's Chat Completions, which Ollama, LM Studio, OpenRouter and Azure speak too. */
async function* chat({ provider, base, model, key }, { system, prompt, maxTokens }, signal) {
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

const headers = (provider, key) => (!key ? {} : provider === 'gemini' ? { 'x-goog-api-key': key } : { authorization: `Bearer ${key}` })

/** The `data:` lines of a stream of server-sent events. */
async function* events(response) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop()
    for (const line of lines) if (line.startsWith('data:') && line.slice(5).trim()) yield line.slice(5).trim()
  }
}

/** fetch, saying in words when the provider cannot be reached at all. */
async function reach(provider, base, url, init) {
  try {
    return await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new Error(provider === 'other' ? `Nothing answers at ${base}. Is the server running?` : `${PROVIDERS[provider].name} can’t be reached. Is ${here} online?`)
  }
}

/** What a provider's refusal means, in words for the user. */
async function refused(provider, response) {
  const name = PROVIDERS[provider].name
  const body = await response.json().catch(() => ({}))
  const said = body.error?.message ?? (typeof body.error === 'string' ? body.error : '')
  if (response.status === 401 || (response.status === 403 && provider !== 'gemini') || /api key not valid/i.test(said)) return new Error(`${capital(name)} didn’t accept the key.`)
  if (response.status === 429) return new Error(`${capital(name)} says to slow down, or the key has no credit left.${said ? ` (${said})` : ''}`)
  if (response.status === 404) return new Error(`${capital(name)} doesn’t know that model.${said ? ` (${said})` : ''}`)
  return new Error(`${capital(name)} answered ${response.status}${said ? `: ${said}` : '.'}`)
}

function anthropicError(error) {
  if (error instanceof Anthropic.APIUserAbortError) return error
  if (error instanceof Anthropic.AuthenticationError) return new Error('Anthropic didn’t accept the key.')
  if (error instanceof Anthropic.PermissionDeniedError) return new Error(`Anthropic didn’t allow this key: ${error.error?.error?.message ?? error.message}`)
  if (error instanceof Anthropic.NotFoundError) return new Error('Anthropic doesn’t know that model.')
  if (error instanceof Anthropic.RateLimitError) return new Error('Anthropic says to slow down. Try again in a moment.')
  if (error instanceof Anthropic.APIConnectionError) return new Error(`Anthropic can’t be reached. Is ${here} online?`)
  if (error instanceof Anthropic.APIError) return new Error(`Anthropic: ${error.error?.error?.message ?? error.message}`)
  return error
}

const capital = (text) => text[0].toUpperCase() + text.slice(1)
