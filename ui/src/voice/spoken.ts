import { fold } from '../../../server/text/fold.ts'
import { oneEditApart } from '../../../server/text/typos.ts'
import { entriesIn, formatPerson, isRoleAddress, localOf, nameOf, personIn } from '../../../server/text/addresses.ts'
import { peopleQuoted } from '../../../server/mail/quotedmail.ts'
import type { VoiceLanguage } from '../../../server/api/voice.js'

/**
 * Dictation text handling, separate from capturing audio: spoken commands (English and German), language detection,
 * and inserting a phrase into the text with the right spacing and a capital at the start of a sentence.
 */

export type Command = 'line' | 'paragraph' | 'bullet' | 'quote' | 'delete' | 'stop'

/** The spoken commands. A command only counts when said alone between pauses; inside a sentence the words are written. */
const COMMANDS: Record<Command, string[]> = {
  line: ['new line', 'next line', 'neue zeile', 'nächste zeile'],
  paragraph: ['new paragraph', 'next paragraph', 'neuer absatz', 'nächster absatz', 'neuer abschnitt'],
  bullet: ['bullet', 'next bullet', 'bullet point', 'new bullet', 'aufzählung', 'aufzählungspunkt', 'nächster punkt', 'neuer punkt'],
  quote: ['quote', 'zitat'],
  delete: ['delete that', 'scratch that', 'undo that', 'lösch das', 'lösche das', 'das löschen', 'streich das'],
  stop: ['stop listening', 'stop dictating', 'stop dictation', 'diktat beenden', 'diktieren beenden', 'stopp'],
}

const BY_WORDS = new Map(Object.entries(COMMANDS).flatMap(([command, phrases]) => phrases.map((words) => [words, command as Command])))

/** The command a phrase says when spoken alone, or undefined for words to write. */
export function commandOf(phrase: string): Command | undefined {
  const words = phrase
    .toLowerCase()
    .replace(/[.,!?;:…"“”„«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return BY_WORDS.get(words)
}

// Common words of each language, enough to tell them apart from a few lines of text.
const GERMAN = new Set('und der die das ist nicht ich du sie wir ihr es ein eine einen mit für auf den dem des zu von im ist sind war hallo danke bitte gerne viele grüße liebe lieber sehr geehrte noch auch aber wenn dass wie was wann morgen heute schon mal doch'.split(' '))
const ENGLISH = new Set('and the is not i you she we they it a an with for on to of in are was hello thanks please best regards dear very still also but if that how what when tomorrow today already just would could will'.split(' '))

/** The language a text is mostly in, judged by its common words; undefined when there is too little to tell. */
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

/** Whether a sentence starts after `before`: at the start of the text or a line, or after . ? ! or …. */
const startsSentence = (before: string) => !before.trim() || /(?:[.!?…]["”»)]?\s*|\n\s*)$/.test(before)

/**
 * Formats a phrase for insertion after `before`: a leading space unless it starts a line, follows whitespace or itself
 * starts with punctuation, and a capital where a sentence starts. Engines capitalise every phrase as if it were its own
 * sentence, so mid-sentence the first letter is left as it came (German nouns keep their capitals).
 */
export function fitted(before: string, phrase: string): string {
  const text = phrase.trim()
  if (!text) return ''
  const space = before && !/\s$/.test(before) && !/^[.,!?;:…)\]]/.test(text) ? ' ' : ''
  const first = startsSentence(before) ? text[0].toLocaleUpperCase() + text.slice(1) : text
  return space + first
}

/**
 * The edit a command makes after `before`: how many trailing spaces to remove (the one after the last phrase) and
 * what to insert: a line break, an empty line, or the start of a bullet or quote on its own line.
 */
export function commandEdit(before: string, command: 'line' | 'paragraph' | 'bullet' | 'quote'): { remove: number; insert: string } {
  const remove = before.length - before.replace(/[ \t]+$/, '').length
  const kept = before.slice(0, before.length - remove)
  const atLineStart = !kept || kept.endsWith('\n')
  if (command === 'line') return { remove, insert: '\n' }
  if (command === 'paragraph') return { remove, insert: kept.endsWith('\n\n') || !kept ? '' : kept.endsWith('\n') ? '\n' : '\n\n' }
  return { remove, insert: `${atLineStart ? '' : '\n'}${command === 'bullet' ? '- ' : '> '}` }
}

/**
 * Names from recipient lines, as words the recogniser should expect: "Anna Weber <anna@example.org>" gives Anna Weber,
 * and a bare address such as "jonas.mueller@…" gives Jonas Mueller when its local part reads as a name.
 */
export function namesIn(...lists: string[]): string[] {
  const names: string[] = []
  for (const list of lists)
    for (const entry of entriesIn(list)) {
      const { name: written, address } = personIn(entry)
      const name = nameOf(written, address)
      if (name) {
        if (/\p{L}/u.test(name) && !/\d/.test(name)) names.push(name)
        continue
      }
      const local = localOf(address).split('+')[0]
      if (!address.includes('@') || isRoleAddress(address)) continue
      const parts = local.split(/[._-]/).filter((p) => /^\p{L}{2,}$/u.test(p))
      if (parts.length && parts.length <= 3 && parts.length === local.split(/[._-]/).length) names.push(parts.map((p) => p[0].toUpperCase() + p.slice(1)).join(' '))
    }
  return [...new Set(names)]
}

/** The plain text of a quoted message's HTML, with a newline at each line break or block end. */
export function textOfHtml(html: string): string {
  if (!html) return ''
  const broken = html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|blockquote|h\d)>/gi, '\n')
  return new DOMParser().parseFromString(broken, 'text/html').body.textContent ?? ''
}

/** Names found in a quoted conversation's attribution lines ("On …, Anna Weber <anna@…> wrote:") and headers. */
export const namesInQuote = (text: string): string[] => namesIn(...peopleQuoted(text).map(formatPerson))

// Common words that must never be corrected to a name, even when they sound like one.
const COMMON = new Set([...GERMAN, ...ENGLISH, ...'hi hey dear thanks thank yes no okay ok see then there here this these those our your their his her its my me him them us oh ah'.split(' ')])

/**
 * A rough phonetic key, for English and German alike, so spellings that sound alike (Fynn/Finn, Meier/Meyer,
 * Kathrin/Catherine, Schmidt/Smith) get the same key: the first sound, then the consonants with repeats collapsed.
 */
function soundOf(word: string): string {
  let w = fold(word).replace(/[^a-z]/g, '')
  for (const [from, to] of [
    [/^kn/, 'n'],
    [/^wr/, 'r'],
    [/sch/g, 's'],
    [/ch/g, 'k'],
    [/ph/g, 'f'],
    [/th/g, 't'],
    [/ck/g, 'k'],
    [/qu/g, 'kv'],
    [/x/g, 'ks'],
    [/c(?=[eiy])/g, 's'],
    [/[cq]/g, 'k'],
    [/z/g, 's'],
    [/dt|d/g, 't'],
    [/w/g, 'v'],
    [/v/g, 'f'],
    [/[jy]/g, 'i'],
    [/gh/g, 'g'],
    [/h/g, ''],
  ] as [RegExp, string][])
    w = w.replace(from, to)
  const first = /^[aeiou]/.test(w) ? 'a' : ''
  return (first + w.replace(/[aeiou]/g, '')).replace(/(.)\1+/g, '$1')
}

/**
 * Corrects the spelling of words in `text` that sound like one of `names` (or a first or last name part of one):
 * "Hi Finn" becomes Fynn, "ask Grazeggers" or "Greg Eggers" becomes Grzegorz. Only capitalised words are considered
 * (recognisers capitalise names), never common words, and a sound shared by two names is left alone. A name that is
 * also a lowercase word (Starke, Weber) gets its capital back beside another part of it or after a title (`capitalised`).
 */
export function withNames(text: string, names: string[]): string {
  const known = new Map<string, string | null>()
  for (const name of names)
    for (const part of name.split(/[\s-]+/)) {
      if (!/^\p{Lu}/u.test(part) || part.length < 3) continue
      const key = soundOf(part)
      if (key.length < 2) continue
      known.set(key, known.has(key) && known.get(key) !== part ? null : part)
    }
  if (!known.size) return text
  const spelled = new Set([...known.values()].filter(Boolean).map((n) => n!.toLowerCase()))
  const match = (word: string) => {
    if (spelled.has(word.toLowerCase()) || COMMON.has(word.toLowerCase())) return undefined
    const key = soundOf(word)
    if (key.length < 2) return undefined
    if (known.has(key)) return known.get(key) ?? undefined
    if (key.length < 5) return undefined
    const close = [...known.entries()].filter(([k, n]) => n && oneEditApart(k, key))
    return close.length === 1 ? close[0][1]! : undefined
  }
  // First try a name heard as two words ("Greg Eggers"), then each word alone.
  const paired = text.replace(/(\p{Lu}\p{Ll}+) (\p{Lu}\p{Ll}+)/gu, (both, a: string, b: string) => {
    if (match(a) || match(b) || spelled.has(a.toLowerCase()) || spelled.has(b.toLowerCase())) return both
    const name = match(a + b.toLowerCase())
    return name ?? both
  })
  const spoken = paired.replace(/\p{Lu}[\p{L}’']*/gu, (word) => {
    const possessive = /(['’]s)$/.exec(word)?.[1] ?? ''
    const bare = possessive ? word.slice(0, -possessive.length) : word
    const name = match(bare)
    return name ? name + possessive : word
  })
  return capitalised(spoken, names)
}

/** Titles that come before a name: "Herr starke", "Prof. weber", "Mrs bell". */
const TITLES = new Set('herr herrn frau prof professor professorin dr doktor mr mrs ms miss mister sir'.split(' '))

/**
 * Restores the capital of a name heard as a lowercase word ("Fynn starke", "Frau weber"), but only beside another part
 * of the same name or after a title; alone it is as likely an ordinary word ("eine starke Leistung").
 */
function capitalised(text: string, names: string[]): string {
  const owners = new Map<string, { part: string; name: number }[]>()
  names.forEach((name, i) => {
    for (const part of name.split(/[\s-]+/))
      if (/^\p{Lu}/u.test(part) && part.length >= 3) owners.set(part.toLowerCase(), [...(owners.get(part.toLowerCase()) ?? []), { part, name: i }])
  })
  const words = text.split(/(\s+)/)
  const bare = (word = '') => word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').toLowerCase()
  const together = (a: string, b: string) => {
    const ownersOfA = owners.get(a)
    return ownersOfA && owners.get(b)?.some((o) => ownersOfA.some((p) => p.name === o.name && p.part.toLowerCase() !== b))
  }
  for (let i = 0; i < words.length; i += 2) {
    const word = /^(\p{Ll}[\p{L}]*)(.*)$/su.exec(words[i])
    const own = word && owners.get(word[1])?.[0]
    if (!word || !own) continue
    const before = words[i - 2]
    const after = words[i + 2]
    const titled = before !== undefined && /^[\p{L}]+\.?$/u.test(before) && TITLES.has(bare(before))
    const besideBefore = before !== undefined && /^\p{L}+$/u.test(before) && together(bare(before), word[1])
    const besideAfter = after !== undefined && !word[2] && /^\p{L}/u.test(after) && together(bare(after), word[1])
    if (titled || besideBefore || besideAfter) words[i] = own.part + word[2]
  }
  return words.join('')
}
