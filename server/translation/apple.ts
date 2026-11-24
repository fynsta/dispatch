import { helper } from '../system/helper.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'

const translator = helper(
  'dispatch-translate',
  'DISPATCH_TRANSLATE_HELPER',
  () => ({
    unreachable: (error) => t('Couldn’t ask Apple’s translation: {error}', { error }),
    slow: t('Apple’s translation took too long.'),
    silent: t('Apple’s translation gave no answer.'),
    refused: t('Apple’s translation refused.'),
  }),
  120_000,
)

const known = new Map<string | undefined, Promise<string[]>>()

export function languages(): Promise<string[]> {
  if (!translator.available()) return Promise.resolve([])
  const which = process.env.DISPATCH_TRANSLATE_HELPER
  if (!known.has(which)) known.set(which, translator.run('languages').catch((error) => (log.warn('translation: could not ask Apple’s languages', { error }), [])))
  return known.get(which) as Promise<string[]>
}

export async function translate(texts: string[], to: string, from?: string): Promise<string[]> {
  try {
    return (await translator.run('translate', { texts, to, ...(from && { from }) })).texts
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'missing') throw Object.assign(new Error(t('This language isn’t downloaded for translating yet.')), { download: from })
    if (code === 'unsupported') throw new Error(t('Apple’s translation can’t translate this message.'))
    throw error
  }
}

export async function download(from: string, to: string, frame: { x: number; y: number; width: number; height: number } | null): Promise<boolean> {
  try {
    await translator.run('prepare', { from, to, ...(frame && { frame }) }, 15 * 60_000)
    return true
  } catch (error) {
    if ((error as { code?: string }).code === 'cancelled') return false
    throw error
  }
}
