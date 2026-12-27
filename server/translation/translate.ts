import { createHash } from 'node:crypto'
import * as ai from '../ai/ai.ts'
import * as aiTranslation from '../ai/translate.ts'
import * as appleTranslation from './apple.ts'
import * as cacheAi from '../mail/cacheAi.ts'
import { settings } from '../settings.ts'
import { t } from '../text/words.ts'
import type { Translator } from '../api/settings.ts'
import { translatorOf, type Piece, type Translating } from './translators.ts'
import type { StreamPart } from '../api/ai.ts'

const MAX_CHARS = 40_000

const TRANSLATORS: Record<Translator, (asked: Translating, onPiece: (piece: Piece) => void, signal: AbortSignal) => Promise<void>> = {
  apple: appleTranslation.translate,
  ai: aiTranslation.translate,
}

export const pickedTranslator = async () => translatorOf(settings().translator, { apple: await appleTranslation.languages(), ai: ai.state().ready })

function firstThatFit(texts: string[]) {
  let size = 0
  return texts.filter((text) => (size += text.length) <= MAX_CHARS)
}

const keyOf = (by: Translator, { texts, to, from }: Translating) => createHash('sha256').update([by, from ?? '', to, ...texts].join('\u0000')).digest('hex')

export async function translate({ accountId, by, ...asked }: Translating & { accountId: string; by: Translator }, say: (part: StreamPart) => void, signal: AbortSignal) {
  const fitting = { ...asked, texts: firstThatFit(asked.texts) }
  if (!fitting.texts.some((text) => text.trim())) return say({ error: t('This message has no text to translate.') })
  const key = keyOf(by, fitting)
  const kept = cacheAi.translationOf(accountId, key)
  if (kept?.length) return kept.forEach((text, index) => say({ index, text }))
  const translated: string[] = []
  await TRANSLATORS[by](fitting, (piece) => ((translated[piece.index] = piece.text), say(piece)), signal)
  if (!signal.aborted && fitting.texts.every((_, index) => translated[index] !== undefined)) cacheAi.saveTranslation(accountId, key, translated)
}
