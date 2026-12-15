import { helper } from '../system/helper.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import { writtenIn } from '../text/languages.ts'
import type { Piece, Translating } from './translators.ts'
import { MINUTE_MS } from '../text/dates.ts'

const translator = helper(
  'dispatch-translate',
  'DISPATCH_TRANSLATE_HELPER',
  () => ({
    unreachable: (error) => t('Couldn’t ask Apple’s translation: {error}', { error }),
    slow: t('Apple’s translation took too long.'),
    silent: t('Apple’s translation gave no answer.'),
  }),
  2 * MINUTE_MS,
)

const known = new Map<string | undefined, Promise<string[]>>()

export function languages(): Promise<string[]> {
  if (!translator.available()) return Promise.resolve([])
  const which = process.env.DISPATCH_TRANSLATE_HELPER
  if (!known.has(which)) known.set(which, translator.run('languages').catch((error) => (log.warn('translation: could not ask Apple’s languages', { error }), [])))
  return known.get(which) as Promise<string[]>
}

export async function translate({ texts, to, from = writtenIn(texts.join('\n\n')) }: Translating, onPiece: (piece: Piece) => void, signal: AbortSignal) {
  try {
    await translator.stream('translate', { texts, to, ...(from && { from }) }, onPiece, { signal })
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'missing') throw Object.assign(new Error(t('This language isn’t downloaded for translating yet.')), { download: from })
    if (code === 'unsupported') throw new Error(t('Apple’s translation can’t translate this message.'))
    throw error
  }
}

export async function download(from: string, to: string, frame: { x: number; y: number; width: number; height: number } | null): Promise<boolean> {
  try {
    await translator.run('prepare', { from, to, ...(frame && { frame }) }, { silence: 15 * MINUTE_MS })
    return true
  } catch (error) {
    if ((error as { code?: string }).code === 'cancelled') return false
    throw error
  }
}
