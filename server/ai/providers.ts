import { phrase } from '../text/i18n.ts'
import type { AiProvider } from '../api/ai.js'

/**
 * A provider the user brings a key for: the `name` messages call it by, its own address (`url`), where its keys are made
 * (`keys`), how one starts (`looks`), and the `label` Settings offers it by where that isn't its name.
 */
export type Provider = { name: string; label?: string; url?: string; keys?: string; looks?: string }

/** OpenAI, which AI and dictation both offer. */
export const OPENAI: Provider = { name: 'OpenAI', url: 'https://api.openai.com/v1', keys: 'https://platform.openai.com/api-keys', looks: 'sk-…' }

/** A server the user gives the address of, which speaks OpenAI's API. */
export const OTHER: Provider = { name: phrase('the server'), label: phrase('Other') }

/**
 * The AI providers. `families` are model names that stand for the newest model of that family; Settings suggests them. For
 * Anthropic the values are the IDs used when the model list can't be fetched.
 */
export const AI_PROVIDERS: Record<AiProvider, Provider & { model?: string; quick?: string; families: Record<string, string | null> }> = {
  anthropic: { name: 'Anthropic', keys: 'https://console.anthropic.com/settings/keys', looks: 'sk-ant-…', model: 'Sonnet', quick: 'Haiku', families: { Opus: 'claude-opus-5-5', Sonnet: 'claude-sonnet-5-5', Haiku: 'claude-haiku-5-5', Fable: 'claude-fable-5-1' } },
  openai: { ...OPENAI, families: {} },
  gemini: { name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', keys: 'https://aistudio.google.com/apikey', looks: 'AIza…', families: { Pro: null, Flash: null, 'Flash-Lite': null } },
  other: { ...OTHER, families: {} },
}
