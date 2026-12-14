import type { Translator } from '../api/settings.ts'

export type Translators = { apple: string[]; ai: boolean }

export type Translating = { texts: string[]; to: string; from?: string }

export type Piece = { index: number; text: string }

export const sameLanguage = (a: string, b: string) => a.split('-')[0].toLowerCase() === b.split('-')[0].toLowerCase()

export const translatorOf = (picked: Translator | undefined, here: Translators): Translator => picked ?? (here.apple.length ? 'apple' : 'ai')

export function canTranslate(picked: Translator | undefined, here: Translators, to: string, from?: string) {
  if (translatorOf(picked, here) === 'ai') return here.ai
  return [to, from].every((tag) => !tag || here.apple.some((one) => sameLanguage(one, tag)))
}
