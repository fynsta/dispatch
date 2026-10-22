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

// Addresses that are a role, not a person.
const ROLES = new Set('info kontakt contact hello hallo hi mail office team support service help sales admin noreply no-reply donotreply newsletter news billing invoice invoices rechnung post buero büro jobs hr press presse'.split(' '))

/**
 * The people in recipients' lines, by name, as words a recogniser should expect: "Anna Weber <anna@example.org>" is Anna
 * Weber, and an address alone, "jonas.mueller@…", Jonas Mueller, where it reads as a name.
 */
export function namesIn(...lists: string[]): string[] {
  const names: string[] = []
  for (const list of lists)
    for (const entry of list.split(/[,;]/)) {
      const name = entry.replace(/<[^>]*>/, '').replace(/["']/g, '').trim()
      if (name && !name.includes('@') && /\p{L}/u.test(name) && !/\d/.test(name)) names.push(name)
      else if (name.includes('@')) {
        const local = name.split('@')[0].split('+')[0]
        if (ROLES.has(local.toLowerCase())) continue
        const parts = local.split(/[._-]/).filter((p) => /^\p{L}{2,}$/u.test(p))
        if (parts.length && parts.length <= 3 && parts.length === local.split(/[._-]/).length) names.push(parts.map((p) => p[0].toUpperCase() + p.slice(1)).join(' '))
      }
    }
  return [...new Set(names)]
}

/** The text of a quoted message's HTML, a line where it breaks one. */
export function textOfHtml(html: string): string {
  if (!html) return ''
  const broken = html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|blockquote|h\d)>/gi, '\n')
  return new DOMParser().parseFromString(broken, 'text/html').body.textContent ?? ''
}

/**
 * The people a quoted conversation names in its headers: "On …, Anna Weber <anna@…> wrote:", "Am … schrieb Anna Weber:",
 * and the From, To and Cc lines of a forwarded message.
 */
export function namesInQuote(text: string): string[] {
  const lines = text.split('\n').map((l) => l.replace(/^[>\s]+/, ''))
  const found: string[] = []
  for (const line of lines) {
    const wrote = /^On .+, (.+?) wrote:$/.exec(line) ?? /^Am .+? schrieb (.+?):$/.exec(line)
    const header = /^(?:From|To|Cc|Von|An|Kopie):\s*(.+)$/i.exec(line)
    if (wrote) found.push(...namesIn(wrote[1]))
    if (header) found.push(...namesIn(header[1]))
  }
  return [...new Set(found)]
}

// Words the sound of a name may hide in, which are never taken for one.
const COMMON = new Set([...GERMAN, ...ENGLISH, ...'hi hey dear thanks thank yes no okay ok see then there here this these those our your their his her its my me him them us oh ah'.split(' ')])

/**
 * How a word sounds, roughly, in English and German alike: what spelling hides, so Fynn and Finn, Meier and Meyer,
 * Kathrin and Catherine, Schmidt and Smith come out the same. The first sound, then the consonants, each once.
 */
export function soundOf(word: string): string {
  let w = word
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/g, '')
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

/** How many letters must change to make one into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/**
 * `text` as heard, with the words that sound like one of `names` (or a part of one, a first or last name) spelled as that
 * name: "Hi Finn" to Fynn, "ask Grazeggers" or "Greg Eggers" to Grzegorz. Only words with a capital are looked at, as
 * recognisers give names one, and never the commonest words; a sound two names share is left alone. A name that is also
 * a lowercase word, as Starke or Weber, gets its capital back beside another part of it or after a title (`capitalised`).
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
    const close = [...known.entries()].filter(([k, n]) => n && Math.abs(k.length - key.length) <= 1 && distance(k, key) <= 1)
    return close.length === 1 ? close[0][1]! : undefined
  }
  // A name heard as two words, "Greg Eggers", first; then each word alone.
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

/** Words that come before a name: "Herr starke", "Prof. weber", "Mrs bell". */
const TITLES = new Set('herr herrn frau prof professor professorin dr doktor mr mrs ms miss mister sir'.split(' '))

/**
 * `text` with a name heard as a lowercase word, "Fynn starke", "Frau weber", spelled with its capital: only beside
 * another part of the same name or after a title, as on its own it is as likely the word, "eine starke Leistung".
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
    const of = owners.get(a)
    return of && owners.get(b)?.some((o) => of.some((p) => p.name === o.name && p.part.toLowerCase() !== b))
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
