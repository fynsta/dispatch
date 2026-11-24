import { phrase } from '../text/i18n.ts'
import type { AiProvider } from '../api/ai.js'

export type Provider = { name: string; label?: string; url?: string; keys?: string; looks?: string }

export const OPENAI: Provider = { name: 'OpenAI', url: 'https://api.openai.com/v1', keys: 'https://platform.openai.com/api-keys', looks: 'sk-…' }

export const OTHER: Provider = { name: phrase('the server'), label: phrase('Other') }

export const AI_PROVIDERS: Record<AiProvider, Provider & { model?: string; quick?: string; families: Record<string, string | null> }> = {
  anthropic: { name: 'Anthropic', keys: 'https://console.anthropic.com/settings/keys', looks: 'sk-ant-…', model: 'Sonnet', quick: 'Haiku', families: { Opus: 'claude-opus-5-5', Sonnet: 'claude-sonnet-5-5', Haiku: 'claude-haiku-5-5', Fable: 'claude-fable-5-1' } },
  openai: { ...OPENAI, families: {} },
  gemini: { name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', keys: 'https://aistudio.google.com/apikey', looks: 'AIza…', families: { Pro: null, Flash: null, 'Flash-Lite': null } },
  other: { ...OTHER, families: {} },
}
