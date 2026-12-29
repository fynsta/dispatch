import { fold, foldedWords, variants } from '../../server/text/fold.ts'
import { oneEditApart } from '../../server/text/typos.ts'

const WORDS: string[][] = [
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

const GROUPS = WORDS.map((group) => group.map(fold))
const KNOWN = new Set(GROUPS.flat())

function matesOf(word: string): string[] {
  const named = GROUPS.filter((group) => group.some((w) => w === word || (word.length >= 3 && w.startsWith(word))))
  return [...new Set(named.flat())].filter((w) => w !== word)
}

function nearIn(word: string, words: string[]) {
  if (word.length < 4 || (word.length === 4 && KNOWN.has(word))) return
  const partsOf = (w: string) => (word.length === 4 ? [w] : [w, w.slice(0, word.length - 1), w.slice(0, word.length), w.slice(0, word.length + 1)])
  return words.find((w) => partsOf(w).some((part) => oneEditApart(word, part)))
}

export type Fields = { name: string; group?: string; also?: string }
type Fit = { score: number; via?: string }

function fit(word: string, name: string, nameWords: string[], group: string, groupWords: string[], alsoWords: string[]): Fit | null {
  if (nameWords.some((w) => w.startsWith(word))) return { score: 0 }
  if (name.includes(word)) return { score: 1 }
  if (group.includes(word)) return { score: 2 }
  const also = alsoWords.find((w) => w.startsWith(word))
  if (also) return { score: 3, via: also }
  const mates = matesOf(word)
  if (mates.some((m) => nameWords.includes(m) || groupWords.includes(m))) return { score: 3 }
  const mate = mates.find((m) => alsoWords.includes(m))
  if (mate) return { score: 3.5, via: mate }
  if (nearIn(word, nameWords) || nearIn(word, groupWords)) return { score: 4 }
  const close = KNOWN.has(word) ? null : nearIn(word, alsoWords)
  return close ? { score: 4, via: close } : null
}

export type Found<T> = { item: T; score: number; via?: string }

export function rank<T>(items: T[], query: string, fields: (item: T) => Fields): Found<T>[] {
  const typed = fold(query).split(/\s+/).filter(Boolean)
  if (!typed.length) return items.map((item) => ({ item, score: 0 }))
  const whole = typed.join(' ')
  const found: Found<T>[] = []
  for (const item of items) {
    const f = fields(item)
    const name = fold(f.name)
    const group = fold(f.group ?? '')
    const [nameWords, groupWords, alsoWords] = [f.name, f.group ?? '', f.also ?? ''].map(foldedWords)
    const fits = typed.map((w) =>
      variants(w)
        .map((v) => fit(v, name, nameWords, group, groupWords, alsoWords))
        .reduce<Fit | null>((best, x) => (x && (!best || x.score < best.score) ? x : best), null),
    )
    if (!fits.every(Boolean)) continue
    const score = fits.reduce((sum, x) => sum + x!.score, 0) - (name.startsWith(whole) ? 10 : 0) - (name === whole || (!KNOWN.has(whole) && oneEditApart(whole, name)) ? 5 : 0)
    found.push({ item, score, via: fits.find((x) => x!.via)?.via })
  }
  return found.sort((a, b) => a.score - b.score)
}
