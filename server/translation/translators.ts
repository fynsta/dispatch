/* Which translator translates mail, for the server and the window alike: the one Settings → General picks, else Apple's on a
 * Mac that has it, else AI. */

export type Translator = 'apple' | 'ai'

/** What can translate here: the languages Apple's translator has (none off a Mac), and whether AI is ready. */
export type Translators = { apple: string[]; ai: boolean }

/** Whether two language tags name one language, whatever their regions (`en-GB` and `en`). */
export const sameLanguage = (a: string, b: string) => a.split('-')[0].toLowerCase() === b.split('-')[0].toLowerCase()

/** The translator in use: the one picked, or the default where none is. */
export const translatorOf = (picked: Translator | undefined, here: Translators): Translator => picked ?? (here.apple.length ? 'apple' : 'ai')

/** Whether the translator in use can translate from `from` (unknown when left out) into `to`. */
export function canTranslate(picked: Translator | undefined, here: Translators, to: string, from?: string) {
  if (translatorOf(picked, here) === 'ai') return here.ai
  return [to, from].every((tag) => !tag || here.apple.some((one) => sameLanguage(one, tag)))
}
