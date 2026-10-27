// AI's routes (server/routes/ai.js): the provider, Ask, summaries, translating and writing.
import type { Summary } from './mail.js'
import type { App as AppOf } from './routes.js'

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
/** A line of what the AI routes stream: text as the model writes it, or what else they say, such as Ask's sources. */
export type StreamPart = { text?: string; error?: string; kept?: boolean; queries?: string[]; followed?: string[]; sources?: { summary: Summary; query: string }[] }

export type Routes = {}
export type App = AppOf<Routes>
