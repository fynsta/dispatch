import type { VoiceLanguage } from './api'

/**
 * What dictation does with what is heard, apart from hearing it: the spoken commands, in English and German, the language
 * a text is in, and how a phrase fits in where it goes, with a space before it and a capital at a sentence's start.
 */

export type Command = 'line' | 'paragraph' | 'bullet' | 'quote' | 'delete' | 'stop'

/** The spoken commands, each said alone, between pauses: the same words in a sentence are written. */
export const COMMANDS: Record<Command, string[]> = {
  line: ['new line', 'next line', 'neue zeile', 'nächste zeile'],
  paragraph: ['new paragraph', 'next paragraph', 'neuer absatz', 'nächster absatz', 'neuer abschnitt'],
  bullet: ['bullet', 'next bullet', 'bullet point', 'new bullet', 'aufzählung', 'aufzählungspunkt', 'nächster punkt', 'neuer punkt'],
  quote: ['quote', 'zitat'],
  delete: ['delete that', 'scratch that', 'undo that', 'lösch das', 'lösche das', 'das löschen', 'streich das'],
  stop: ['stop listening', 'stop dictating', 'stop dictation', 'diktat beenden', 'diktieren beenden', 'stopp'],
}

const BY_WORDS = new Map(Object.entries(COMMANDS).flatMap(([command, said]) => said.map((words) => [words, command as Command])))

/** The command a phrase is, said alone, or undefined for words to write. */
export function commandOf(phrase: string): Command | undefined {
  const words = phrase
    .toLowerCase()
    .replace(/[.,!?;:…"“”„«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return BY_WORDS.get(words)
}

// The commonest words of each language, which tell them apart in a few lines.
const GERMAN = new Set('und der die das ist nicht ich du sie wir ihr es ein eine einen mit für auf den dem des zu von im ist sind war hallo danke bitte gerne viele grüße liebe lieber sehr geehrte noch auch aber wenn dass wie was wann morgen heute schon mal doch'.split(' '))
const ENGLISH = new Set('and the is not i you she we they it a an with for on to of in are was hello thanks please best regards dear very still also but if that how what when tomorrow today already just would could will'.split(' '))

/** The language a text is mostly in, by its commonest words, or undefined when it can't tell. */
export function languageOf(text: string): VoiceLanguage | undefined {
  let german = 0
  let english = 0
  for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    if (GERMAN.has(word)) german++
    if (ENGLISH.has(word)) english++
  }
  if (german + english < 3) return undefined
  return german > english ? 'de' : english > german ? 'en' : undefined
}

/** Where a sentence starts: at the start of the text or of a line, or after a full stop, a question or an exclamation. */
const startsSentence = (before: string) => !before.trim() || /(?:[.!?…]["”»)]?\s*|\n\s*)$/.test(before)

/**
 * A phrase as it goes in after `before`: with a space before it unless it starts a line or follows one, or itself starts
 * with punctuation, and with a capital where it starts a sentence. Engines give each phrase as if it were a sentence of
 * its own; in the middle of one, its first letter is left as it came, as German nouns have their capitals.
 */
export function fitted(before: string, phrase: string): string {
  const text = phrase.trim()
  if (!text) return ''
  const space = before && !/\s$/.test(before) && !/^[.,!?;:…)\]]/.test(text) ? ' ' : ''
  const first = startsSentence(before) ? text[0].toLocaleUpperCase() + text.slice(1) : text
  return space + first
}

/**
 * What a command does after `before`: the spaces to take off its end (the one after the last phrase, as a new line
 * starts) and what to put in: a line break, an empty line, or the start of a bullet or a quote on a line of its own.
 */
export function commandEdit(before: string, command: 'line' | 'paragraph' | 'bullet' | 'quote'): { remove: number; insert: string } {
  const remove = before.length - before.replace(/[ \t]+$/, '').length
  const kept = before.slice(0, before.length - remove)
  const atLineStart = !kept || kept.endsWith('\n')
  if (command === 'line') return { remove, insert: '\n' }
  if (command === 'paragraph') return { remove, insert: kept.endsWith('\n\n') || !kept ? '' : kept.endsWith('\n') ? '\n' : '\n\n' }
  return { remove, insert: `${atLineStart ? '' : '\n'}${command === 'bullet' ? '- ' : '> '}` }
}

/** The people a message is to, by name, as words a recogniser should expect: "Anna Weber <anna@example.org>, jonas@…" */
export function namesIn(...lists: string[]): string[] {
  const names: string[] = []
  for (const list of lists)
    for (const entry of list.split(/[,;]/)) {
      const name = entry.replace(/<[^>]*>/, '').replace(/["']/g, '').trim()
      if (name && !name.includes('@')) names.push(name)
    }
  return [...new Set(names)]
}
