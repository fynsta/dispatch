import { helper } from '../system/helper.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'

/*
 * Apple's translation on this Mac, through the dispatch-translate helper (native/translate.swift), which needs macOS 26.
 * DISPATCH_TRANSLATE_HELPER replaces the helper, as tests and demos do (test/fake-translate.ts), or is 'none'.
 */

const translator = helper(
  'dispatch-translate',
  'DISPATCH_TRANSLATE_HELPER',
  () => ({
    unreachable: (error) => t('Could not ask Apple’s translation: {error}', { error }),
    slow: t('Apple’s translation took too long.'),
    silent: t('Apple’s translation gave no answer.'),
    refused: t('Apple’s translation refused.'),
  }),
  120_000,
)

// By the helper asked, which tests change.
const known = new Map<string | undefined, Promise<string[]>>()

/** The languages Apple's translator has here, asked once; none off a Mac, before macOS 26, or when it fails. */
export function languages(): Promise<string[]> {
  if (!translator.available()) return Promise.resolve([])
  const which = process.env.DISPATCH_TRANSLATE_HELPER
  if (!known.has(which)) known.set(which, translator.run('languages').catch((error) => (log.warn('translation: could not ask Apple’s languages', { error }), [])))
  return known.get(which) as Promise<string[]>
}

/** Each of `texts` translated into `to`, from `from` or else the language they are told to be in. */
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

/**
 * Asks to download what translating `from` into `to` needs, with Apple's prompt shown over `frame` (Dispatch's window), and
 * waits for the download. Resolves false when the prompt is cancelled.
 */
export async function download(from: string, to: string, frame: { x: number; y: number; width: number; height: number } | null): Promise<boolean> {
  try {
    await translator.run('prepare', { from, to, ...(frame && { frame }) }, 15 * 60_000)
    return true
  } catch (error) {
    if ((error as { code?: string }).code === 'cancelled') return false
    throw error
  }
}
