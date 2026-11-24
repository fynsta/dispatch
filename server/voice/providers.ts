import { phrase } from '../text/i18n.ts'
import { OPENAI, OTHER, type Provider } from '../ai/providers.ts'
import type { SpeechProvider } from '../api/voice.js'

/** The speech providers, each with the transcription model used when none is picked. */
export const SPEECH_PROVIDERS: Record<SpeechProvider, Provider & { model: string }> = {
  groq: { name: 'Groq', url: 'https://api.groq.com/openai/v1', keys: 'https://console.groq.com/keys', looks: 'gsk_…', model: 'whisper-large-v3-turbo' },
  mistral: { name: 'Mistral', url: 'https://api.mistral.ai/v1', keys: 'https://console.mistral.ai/api-keys', looks: '…', model: 'voxtral-mini-latest' },
  openai: { ...OPENAI, model: 'gpt-transcribe' },
  other: { ...OTHER, label: phrase('Other (OpenAI-compatible)'), model: 'whisper-1' },
}
