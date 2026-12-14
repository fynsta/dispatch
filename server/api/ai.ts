// AI's routes (server/routes/ai.ts): the provider, Ask, summaries, translating and writing.
import * as v from 'valibot'
import { Occurrence } from './calendar.ts'
import { elsewhere, type Contracts } from './contract.ts'
import { Summary } from './mail.ts'
import { Correspondent } from './people.ts'
import { Task } from './tasks.ts'

export const AiProvider = v.picklist(['anthropic', 'openai', 'gemini', 'other'])
export type AiProvider = v.InferOutput<typeof AiProvider>
/**
 * Settings → AI: provider and model, `url` for another server, `style` (how the user writes), the account IDs `left`
 * out, the key's last four characters, whether AI is ready to use, and this month's token usage.
 */
export const AiState = v.object({
  on: v.boolean(),
  provider: v.nullable(AiProvider),
  model: v.nullable(v.string()),
  /** A cheaper model for summaries and search; when unset, `model` does them. */
  quick: v.nullable(v.string()),
  url: v.nullable(v.string()),
  style: v.string(),
  left: v.array(v.string()),
  key: v.nullable(v.string()),
  ready: v.boolean(),
  /** The model ID that `model` and `quick` currently resolve to when they name a family such as "Opus"; null when it is already an ID. */
  resolved: v.object({ model: v.nullable(v.string()), quick: v.nullable(v.string()) }),
  /**
   * This month's use in tokens and, at list prices, dollars: in total and per model (null model for use counted before
   * models were tracked). `cost` is null for a model whose price is unknown; `priced` says whether every model's is known.
   */
  usage: v.object({
    input: v.number(),
    output: v.number(),
    cost: v.number(),
    priced: v.boolean(),
    models: v.array(v.object({ model: v.nullable(v.string()), input: v.number(), output: v.number(), cost: v.nullable(v.number()) })),
  }),
})
export type AiState = v.InferOutput<typeof AiState>
export const AI_OFF: AiState = {
  on: false,
  provider: null,
  model: null,
  quick: null,
  url: null,
  style: '',
  left: [],
  key: null,
  ready: false,
  resolved: { model: null, quick: null },
  usage: { input: 0, output: 0, cost: 0, priced: true, models: [] },
}
/** The changes Settings → AI can send: its fields, and `key` (the provider's key, or empty to remove it). */
export const AiChange = v.object({ ...v.partial(v.pick(AiState, ['on', 'provider', 'model', 'quick', 'url', 'style', 'left'])).entries, key: v.optional(v.string()) })
export type AiChange = v.InferOutput<typeof AiChange>
/** What the provider offers: its models with display names, and the model families with the model each currently resolves to. */
export const AiCatalog = v.object({ models: v.array(v.string()), names: v.record(v.string(), v.string()), families: v.array(v.object({ name: v.string(), id: v.string() })), resolved: AiState.entries.resolved })
export type AiCatalog = v.InferOutput<typeof AiCatalog>
/** A source of an Ask answer: a message or a calendar event, with the search that found it. */
export const AskFound = v.union([
  v.object({ summary: Summary, query: v.string() }),
  v.object({ event: Occurrence.schema, query: v.string() }),
  v.object({ task: Task.schema, query: v.string() }),
  v.object({ person: Correspondent, query: v.string() }),
])
export type AskFound = v.InferOutput<typeof AskFound>
/** One streamed line from the AI routes: model text, or other parts such as Ask's sources. */
/** `download`, with an error: the language to download for Apple's translation first. */
export const StreamPart = v.object({
  text: v.optional(v.string()),
  index: v.optional(v.number()),
  error: v.optional(v.string()),
  download: v.optional(v.string()),
  kept: v.optional(v.boolean()),
  queries: v.optional(v.array(v.string())),
  followed: v.optional(v.array(v.string())),
  sources: v.optional(v.array(AskFound)),
})
export type StreamPart = v.InferOutput<typeof StreamPart>
/** A task the AI suggests from a conversation: its title and due day or instant (null for none). */
export const TaskSuggestion = v.object({ title: v.string(), due: v.nullable(v.string()) })
export type TaskSuggestion = v.InferOutput<typeof TaskSuggestion>

/** A conversation for AI to read: its messages and subject. */
const ConversationRead = v.object({ items: v.array(Summary), subject: v.optional(v.string()) })
/**
 * Input for Write with AI: the draft's account, sender identity, recipients and subject; what a reply or forward quotes
 * as HTML (`quote`) or text (`original`); the instruction; the draft's text and the `selected` part; with `tidy`, the
 * text is dictation to clean up, with the `names` of the people in the conversation.
 */
export const WriteRequest = v.object({
  accountId: v.string(),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  cc: v.optional(v.string()),
  subject: v.optional(v.string()),
  quote: v.optional(v.string()),
  original: v.optional(v.string()),
  replying: v.optional(v.boolean()),
  /** The Message-ID of the mail being replied to or forwarded. */
  inReplyTo: v.optional(v.string()),
  forwarding: v.optional(v.string()),
  instruction: v.optional(v.string()),
  tidy: v.optional(v.boolean()),
  names: v.optional(v.array(v.string())),
  text: v.optional(v.string()),
  selected: v.optional(v.string()),
})
export type WriteRequest = v.InferOutput<typeof WriteRequest>
/** Summarize a conversation, or with `question` answer a question about it, given the earlier exchange in `before`. */
const SummaryRequest = v.object({ ...ConversationRead.entries, question: v.optional(v.string()), before: v.optional(v.array(v.object({ question: v.string(), answer: v.string() }))) })
/** The pieces of a message of `accountId`'s to translate into `language` (a tag such as 'de'), from `from` where its language is known. */
const TranslateRequest = v.object({ accountId: v.string(), texts: v.array(v.string()), language: v.optional(v.string()), from: v.optional(v.string()) })
const AskRequest = v.object({ question: v.string() })

export const routes = {
  'PUT /api/ai': { body: AiChange, answer: AiState },
  'POST /api/ai/check': { answer: AiCatalog },
  // The routes that stream the model's output answer with JSON lines, read by apiStream.
  'POST /api/ai/write': { body: WriteRequest, answer: elsewhere, lines: StreamPart },
  'POST /api/ai/summary': { body: SummaryRequest, answer: elsewhere, lines: StreamPart },
  // With Apple's translation or AI, as Settings → General picks.
  'POST /api/translate': { body: TranslateRequest, answer: elsewhere, lines: StreamPart },
  // Asks to download what Apple's translation needs, with Apple's prompt over Dispatch; `installed` is false when cancelled.
  'POST /api/translate/download': { body: v.object({ from: v.string(), to: v.string() }), answer: v.object({ installed: v.boolean() }) },
  'POST /api/ai/tasks': { body: ConversationRead, answer: v.object({ suggestions: v.array(TaskSuggestion) }) },
  'POST /api/ai/ask': { body: AskRequest, answer: elsewhere, lines: StreamPart },
  // Search in plain words: the resulting query, and whether the model (`ai`) or the local word reader (`words`) made it.
  'POST /api/ai/query': { body: v.object({ text: v.string() }), answer: v.object({ query: v.string(), by: v.picklist(['ai', 'words']) }) },
  // The model's whole answer, for extensions; `accounts` are those whose mail the prompt holds, refused when one is left out of AI.
  'POST /api/ai/answer': { body: v.object({ system: v.string(), prompt: v.string(), quick: v.optional(v.boolean()), accounts: v.array(v.string()) }), answer: v.object({ text: v.string() }) },
  // What so many tokens would cost at list prices with the model `answer` would use; null where unknown.
  'POST /api/ai/cost': { body: v.object({ input: v.number(), output: v.number(), quick: v.optional(v.boolean()) }), answer: v.object({ cost: v.nullable(v.number()) }) },
} satisfies Contracts
