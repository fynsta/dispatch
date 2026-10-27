// AI's routes (server/routes/ai.js): the provider, Ask, summaries, translating and writing.
import type { Occurrence } from './calendar.js'
import type { Summary } from './mail.js'
import type { App as AppOf, Elsewhere } from './routes.js'

export type AiProvider = 'anthropic' | 'openai' | 'gemini' | 'other'
/**
 * Settings → AI: the provider and model, `url` for another server, `style` (how the user writes), the account IDs `left` out,
 * the key's last four characters, whether it can be asked, and the tokens of this month.
 */
export type AiState = {
  on: boolean
  provider: AiProvider | null
  model: string | null
  /** A cheaper model for summaries and search, else `model` does them. */
  quick: string | null
  url: string | null
  style: string
  left: string[]
  key: string | null
  ready: boolean
  /** The model each of `model` and `quick` stands for now, where it is a family such as "Opus"; null where it is an ID. */
  resolved: { model: string | null; quick: string | null }
  /**
   * The month's use, in tokens and at list prices in dollars, in all and by model (null for use counted before models
   * were); `cost` is null for a model whose price isn't known, and `priced` says whether every model's is.
   */
  usage: { input: number; output: number; cost: number; priced: boolean; models: { model: string | null; input: number; output: number; cost: number | null }[] }
}
/** What Settings → AI can be given: its fields, and `key`, the provider's key, or empty to remove it. */
export type AiChanges = Partial<Pick<AiState, 'on' | 'provider' | 'model' | 'quick' | 'url' | 'style' | 'left'>> & { key?: string }
/** What the provider lists: its models, their names, and the families that stand for one, with what each stands for now. */
export type AiCatalog = { models: string[]; names: Record<string, string>; families: { name: string; id: string }[]; resolved: AiState['resolved'] }
/** What Ask your mail answered from: a message, or an event in the calendar, with the search that found it. */
export type Found = { summary: Summary; query: string } | { event: Occurrence; query: string }
/** A line of what the AI routes stream: text as the model writes it, or what else they say, such as Ask's sources. */
export type StreamPart = { text?: string; error?: string; kept?: boolean; queries?: string[]; followed?: string[]; sources?: Found[] }
/** A task the AI suggests from a conversation: what to do, and when it is due, a day or an instant, or null. */
export type TaskSuggestion = { title: string; due: string | null }

/** A conversation for AI to read: its messages and subject. */
export type Conversation = { items: Summary[]; subject?: string }
/**
 * What Write with AI is given: the draft's account, identity, recipients and subject; what a reply or forward quotes, as
 * HTML (`quote`) or as text (`original`); the instruction; the draft's own text and the part `selected`; with `tidy`,
 * what was dictated, to tidy up, with the `names` of the people in the conversation.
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
  /** The Message-ID of the mail a reply answers or a forward passes on. */
  inReplyTo?: string
  forwarding?: string
  instruction?: string
  tidy?: boolean
  names?: string[]
  text?: string
  selected?: string
}
/** A summary of a conversation, or with `question` an answer about it, after the questions asked `before`. */
export type SummaryRequest = Conversation & { question?: string; before?: { question: string; answer: string }[] }
/** A message to translate into `language`, a tag such as 'de'. */
export type TranslateRequest = { item: Summary; subject?: string; language?: string }
export type AskRequest = { question: string }

export type Routes = {
  'PUT /api/ai': { body: AiChanges; answer: AiState }
  'POST /api/ai/check': { answer: AiCatalog }
  // The AI routes that write as the model does answer with lines, read by apiStream.
  'POST /api/ai/write': { body: WriteRequest; answer: Elsewhere; lines: StreamPart }
  'POST /api/ai/summary': { body: SummaryRequest; answer: Elsewhere; lines: StreamPart }
  'POST /api/ai/translate': { body: TranslateRequest; answer: Elsewhere; lines: StreamPart }
  'POST /api/ai/tasks': { body: Conversation; answer: { suggestions: TaskSuggestion[] } }
  'POST /api/ai/ask': { body: AskRequest; answer: Elsewhere; lines: StreamPart }
  // Search as you'd say it: the search, and whether the model or the words on this Mac made it.
  'POST /api/ai/query': { body: { text: string }; answer: { query: string; by: 'ai' | 'words' } }
}
export type App = AppOf<Routes>
