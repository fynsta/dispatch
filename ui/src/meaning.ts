/**
 * Search by meaning rather than exact name, for the palette and Settings search: "export" finds Save as .eml, "trash"
 * finds Delete, "snoze" finds Snooze. Every typed word must match, ranked best to worst by:
 *
 * 1. a name word that starts with it, or a name containing it;
 * 2. the item's group (an account, a section);
 * 3. its meaning: a word in `also` (search words the name doesn't show), or a synonym from the same group in `WORDS`
 *    (English and German alike, so either finds it in the language shown);
 * 4. a word of five letters or more with one letter wrong, missing, extra or swapped, in the name, group or `also`.
 *
 * A name that starts with the whole query ranks first, and an exact name before a longer one.
 */

import { fold, variants } from '../../server/text/fold.ts'

/** Synonym groups (English and German): typing one word finds the others in its group. */
export const WORDS: string[][] = [
  ['export', 'save', 'download', 'backup', 'exportieren', 'sichern', 'speichern', 'herunterladen', 'export'],
  ['import', 'upload', 'importieren', 'hochladen'],
  ['delete', 'remove', 'trash', 'bin', 'erase', 'discard', 'löschen', 'entfernen', 'papierkorb', 'wegwerfen'],
  ['find', 'search', 'lookup', 'filter', 'suchen', 'suche', 'finden'],
  ['write', 'compose', 'draft', 'schreiben', 'verfassen', 'entwurf'],
  ['settings', 'preferences', 'options', 'config', 'configure', 'setup', 'einstellungen', 'optionen'],
  ['color', 'colour', 'farbe', 'ordnerfarbe'],
  ['rename', 'retitle', 'umbenennen', 'nennen'],
  ['move', 'file', 'bewegen', 'verschieben', 'ablegen'],
  ['print', 'paper', 'printer', 'drucken', 'drucker'],
  ['pdf', 'document'],
  ['later', 'snooze', 'remind', 'postpone', 'defer', 'snoozen', 'später', 'erinnern', 'zurückstellen'],
  ['unsubscribe', 'unfollow', 'optout', 'abbestellen', 'abmelden', 'kündigen'],
  ['subscribe', 'follow', 'abonnieren', 'folgen'],
  ['mute', 'silence', 'quiet', 'ignore', 'stumm', 'ignorieren'],
  ['spam', 'junk', 'phishing', 'werbung'],
  ['source', 'original', 'raw', 'headers', 'quelltext', 'kopfzeilen'],
  ['refresh', 'fetch', 'reload', 'sync', 'aktualisieren', 'abrufen'],
  ['undo', 'revert', 'rückgängig'],
  ['shortcuts', 'keys', 'keyboard', 'hotkeys', 'bindings', 'tastaturkurzbefehle', 'kurzbefehle', 'tasten', 'tastenkürzel'],
  ['help', 'tour', 'guide', 'tutorial', 'hilfe', 'rundgang', 'einführung'],
  ['contacts', 'people', 'addresses', 'kontakte', 'personen', 'leute', 'adressen'],
  ['calendar', 'schedule', 'events', 'meetings', 'appointments', 'kalender', 'termine', 'ereignisse'],
  ['event', 'meeting', 'appointment', 'termin', 'ereignis', 'besprechung'],
  ['task', 'tasks', 'todo', 'todos', 'reminder', 'reminders', 'aufgabe', 'aufgaben', 'erinnerung'],
  ['feed', 'feeds', 'rss', 'atom', 'news', 'blog', 'newsletter'],
  ['ai', 'summarize', 'summary', 'ask', 'assistant', 'chatgpt', 'claude', 'llm', 'ki', 'zusammenfassen', 'zusammenfassung', 'fragen'],
  ['translate', 'translation', 'language', 'übersetzen', 'übersetzung'],
  ['dictate', 'dictation', 'voice', 'speech', 'speak', 'microphone', 'diktieren', 'diktat', 'sprache', 'sprechen', 'mikrofon'],
  ['vacation', 'away', 'autoreply', 'auto-reply', 'out-of-office', 'abwesenheit', 'urlaub', 'abwesend'],
  ['account', 'accounts', 'mailbox', 'login', 'konto', 'konten'],
  ['signature', 'signatures', 'snippets', 'templates', 'signatur', 'signaturen', 'vorlagen', 'textbausteine'],
  ['alias', 'aliases', 'identity', 'identities', 'sender', 'absender', 'absenderadressen'],
  ['rules', 'rule', 'filters', 'filter', 'regeln', 'regel'],
  ['booking', 'availability', 'calendly', 'appointment', 'buchung', 'buchungslink', 'verfügbarkeit'],
  ['window', 'fenster'],
  ['sidebar', 'panel', 'navigation', 'seitenleiste'],
  ['look', 'appearance', 'theme', 'dark', 'light', 'darstellung', 'aussehen', 'design', 'dunkel', 'hell', 'erscheinungsbild'],
  ['update', 'upgrade', 'version', 'aktualisierung'],
  ['attachment', 'attachments', 'files', 'anhang', 'anhänge', 'dateien'],
  ['label', 'labels', 'tag', 'tags', 'etikett', 'etiketten'],
  ['select', 'pick', 'auswählen'],
  ['open', 'show', 'view', 'öffnen', 'zeigen', 'anzeigen'],
  ['hide', 'close', 'collapse', 'ausblenden', 'verbergen', 'schließen'],
  ['inbox', 'posteingang', 'eingang'],
  ['folder', 'folders', 'mailbox', 'ordner'],
  ['copy', 'clipboard', 'kopieren'],
  ['browser', 'web', 'online', 'website'],
  ['default', 'standard', 'mailto'],
  ['notifications', 'notification', 'notify', 'alerts', 'benachrichtigung', 'benachrichtigungen', 'benachrichtigen', 'mitteilung', 'mitteilungen'],
  ['encryption', 'encrypt', 'encrypted', 'verschlüsselung', 'verschlüsseln', 'verschlüsselt'],
]

/** Lower-cases and strips accents for comparison: "Löschen" becomes "loschen", "Straße" "strasse" (see server/text/fold.ts). */
export const plain = (s: string) => fold(s)

const wordsOf = (s: string) => plain(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

const GROUPS = WORDS.map((group) => group.map(plain))
// A known word is never fuzzy-matched against hidden words: "print" must not match "paint".
const KNOWN = new Set(GROUPS.flat())

/** Synonyms of `word`: the other words of each group that has it (or has a word it prefixes, from three letters). */
function matesOf(word: string): string[] {
  const named = GROUPS.filter((group) => group.some((w) => w === word || (word.length >= 3 && w.startsWith(word))))
  return [...new Set(named.flat())].filter((w) => w !== word)
}

/** Whether `a` equals `b` with at most one letter wrong, missing or extra, or two swapped. */
function near(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const [restA, restB] = [a.slice(i), b.slice(i)]
  return restA.slice(1) === restB.slice(1) || restA.slice(1) === restB || restA === restB.slice(1) || (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
}

/** Returns a word of `words` that `word` is one letter off from, whole or as far as it has been typed. */
const nearIn = (word: string, words: string[]) =>
  word.length >= 5 && words.find((w) => [w, w.slice(0, word.length - 1), w.slice(0, word.length), w.slice(0, word.length + 1)].some((part) => near(word, part)))

export type Fields = { name: string; group?: string; also?: string }
type Fit = { score: number; via?: string }

/** Score of one typed word: lower is better, null means no match; `via` is the hidden word that matched. */
function fit(word: string, name: string, nameWords: string[], group: string, groupWords: string[], alsoWords: string[]): Fit | null {
  if (nameWords.some((w) => w.startsWith(word))) return { score: 0 }
  if (name.includes(word)) return { score: 1 }
  if (group.includes(word)) return { score: 2 }
  const also = alsoWords.find((w) => w.startsWith(word))
  if (also) return { score: 3, via: also }
  const mates = matesOf(word)
  if (mates.some((m) => nameWords.includes(m) || groupWords.includes(m))) return { score: 3 }
  // A synonym of a name word ranks above a synonym of an `also` word: "dark" finds Appearance before Search.
  const mate = mates.find((m) => alsoWords.includes(m))
  if (mate) return { score: 3.5, via: mate }
  if (nearIn(word, nameWords) || nearIn(word, groupWords)) return { score: 4 }
  const close = KNOWN.has(word) ? null : nearIn(word, alsoWords)
  return close ? { score: 4, via: close } : null
}

export type Found<T> = { item: T; score: number; via?: string }

/** The items that every word of `query` matches, best first, each with the hidden word that matched (if any). */
export function rank<T>(items: T[], query: string, fields: (item: T) => Fields): Found<T>[] {
  // Split on whitespace only, so "b@example" stays whole and can match an address.
  const typed = plain(query).split(/\s+/).filter(Boolean)
  if (!typed.length) return items.map((item) => ({ item, score: 0 }))
  const whole = typed.join(' ')
  const found: Found<T>[] = []
  for (const item of items) {
    const f = fields(item)
    const name = plain(f.name)
    const group = plain(f.group ?? '')
    const [nameWords, groupWords, alsoWords] = [f.name, f.group ?? '', f.also ?? ''].map(wordsOf)
    // ae, oe and ue match ä, ö and ü, as in the mail search.
    const fits = typed.map((w) =>
      variants(w)
        .map((v) => fit(v, name, nameWords, group, groupWords, alsoWords))
        .reduce<Fit | null>((best, x) => (x && (!best || x.score < best.score) ? x : best), null),
    )
    if (!fits.every(Boolean)) continue
    // An exact name ranks before a longer name that starts with the query.
    const score = fits.reduce((sum, x) => sum + x!.score, 0) - (name.startsWith(whole) ? 10 : 0) - (name === whole ? 5 : 0)
    found.push({ item, score, via: fits.find((x) => x!.via)?.via })
  }
  return found.sort((a, b) => a.score - b.score)
}
