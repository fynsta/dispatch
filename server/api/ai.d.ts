// AI's routes (server/routes/ai.ts): the provider, Ask, summaries, translating and writing.
import type { Occurrence } from './calendar.js'
import type { Summary } from './mail.js'
import type { Task } from './tasks.js'
import type { Correspondent } from './people.js'
import type { App as AppOf, Elsewhere } from './routes.js'

export type AiProvider = 'anthropic' | 'openai' | 'gemini' | 'other'
/**
 * Settings → AI: provider and model, `url` for another server, `style` (how the user writes), the account IDs `left`
 * out, the key's last four characters, whether AI is ready to use, and this month's token usage.
 */
export type AiState = {
  on: boolean
  provider: AiProvider | null
  model: string | null
  /** A cheaper model for summaries and search; when unset, `model` does them. */
  quick: string | null
  url: string | null
  style: string
  left: string[]
  key: string | null
  ready: boolean
  /** The model ID that `model` and `quick` currently resolve to when they name a family such as "Opus"; null when it is already an ID. */
  resolved: { model: string | null; quick: string | null }
  /**
   * This month's use in tokens and, at list prices, dollars: in total and per model (null model for use counted before
   * models were tracked). `cost` is null for a model whose price is unknown; `priced` says whether every model's is known.
   */
  usage: { input: number; output: number; cost: number; priced: boolean; models: { model: string | null; input: number; output: number; cost: number | null }[] }
}
/** The changes Settings → AI can send: its fields, and `key` (the provider's key, or empty to remove it). */
export type AiChanges = Partial<Pick<AiState, 'on' | 'provider' | 'model' | 'quick' | 'url' | 'style' | 'left'>> & { key?: string }
/** What the provider offers: its models with display names, and the model families with the model each currently resolves to. */
export type AiCatalog = { models: string[]; names: Record<string, string>; families: { name: string; id: string }[]; resolved: AiState['resolved'] }
/** A source of an Ask answer: a message or a calendar event, with the search that found it. */
export type AskFound = ({ summary: Summary } | { event: Occurrence } | { task: Task } | { person: Correspondent }) & { query: string }
/** One streamed line from the AI routes: model text, or other parts such as Ask's sources. */
/** `download`, with an error: the language to download for Apple's translation first. */
export type StreamPart = { text?: string; index?: number; error?: string; download?: string; kept?: boolean; queries?: string[]; followed?: string[]; sources?: AskFound[] }
/** A task the AI suggests from a conversation: its title and due day or instant (null for none). */
export type TaskSuggestion = { title: string; due: string | null }

/** A conversation for AI to read: its messages and subject. */
export type ConversationRead = { items: Summary[]; subject?: string }
/**
 * Input for Write with AI: the draft's account, sender identity, recipients and subject; what a reply or forward quotes
 * as HTML (`quote`) or text (`original`); the instruction; the draft's text and the `selected` part; with `tidy`, the
 * text is dictation to clean up, with the `names` of the people in the conversation.
 */
export type WriteRequest = {
  accountId: string
  from?: string
  to?: string
  cc?: string
  subject?: string
  quote?: string
  original?: string
  replying?: boolean
  /** The Message-ID of the mail being replied to or forwarded. */
  inReplyTo?: string
  forwarding?: string
  instruction?: string
  tidy?: boolean
  names?: string[]
  text?: string
  selected?: string
}
/** Summarize a conversation, or with `question` answer a question about it, given the earlier exchange in `before`. */
export type SummaryRequest = ConversationRead & { question?: string; before?: { question: string; answer: string }[] }
/** The pieces of a message of `accountId`'s to translate into `language` (a tag such as 'de'), from `from` where its language is known. */
export type TranslateRequest = { accountId: string; texts: string[]; language?: string; from?: string }
export type AskRequest = { question: string }

export type Routes = {
  'PUT /api/ai': { body: AiChanges; answer: AiState }
  'POST /api/ai/check': { answer: AiCatalog }
  // The routes that stream the model's output answer with JSON lines, read by apiStream.
  'POST /api/ai/write': { body: WriteRequest; answer: Elsewhere; lines: StreamPart }
  'POST /api/ai/summary': { body: SummaryRequest; answer: Elsewhere; lines: StreamPart }
  // With Apple's translation or AI, as Settings → General picks.
  'POST /api/translate': { body: TranslateRequest; answer: Elsewhere; lines: StreamPart }
  // Asks to download what Apple's translation needs, with Apple's prompt over Dispatch; `installed` is false when cancelled.
  'POST /api/translate/download': { body: { from: string; to: string }; answer: { installed: boolean } }
  'POST /api/ai/tasks': { body: ConversationRead; answer: { suggestions: TaskSuggestion[] } }
  'POST /api/ai/ask': { body: AskRequest; answer: Elsewhere; lines: StreamPart }
  // Search in plain words: the resulting query, and whether the model (`ai`) or the local word reader (`words`) made it.
  'POST /api/ai/query': { body: { text: string }; answer: { query: string; by: 'ai' | 'words' } }
  // The model's whole answer, for extensions; `accounts` are those whose mail the prompt holds, refused when one is left out of AI.
  'POST /api/ai/answer': { body: { system: string; prompt: string; quick?: boolean; accounts: string[] }; answer: { text: string } }
  // What so many tokens would cost at list prices with the model `answer` would use; null where unknown.
  'POST /api/ai/cost': { body: { input: number; output: number; quick?: boolean }; answer: { cost: number | null } }
}
export type App = AppOf<Routes>
