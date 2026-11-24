import { day as dayOf, tokens } from '../query.ts'
import { addDays, dayKey, isDayOf, namesIn, startOfDay, startOfWeek } from '../text/dates.ts'
import { settings } from '../settings.ts'
import { fold, spelledOut } from '../text/fold.ts'
import { TIME_WORDS, type TimeWords } from '../text/vocabulary.ts'

/*
 * Parses natural-language search (`?` in the search field, English or German) into Dispatch's query syntax (query.ts)
 * without AI: sender and recipients, dates ("last week", "in March", "since Monday", "the last 3 days"), unread, starred,
 * newsletters, attachments and folders. Other words are searched as they are, plurals reduced to their stem. With AI on,
 * the model reads the question instead (ask.ts); this parser is the fallback when AI is off or unreachable. `tidied`
 * rewrites Gmail operators in a model's answer into ones Dispatch reads.
 */

// Words compared folded, without apostrophes or hyphens.
const plain = (word: string) => fold(word).replace(/['’-]/g, '')
/** A lookup set of space-separated words. */
const set = (words: string): Set<string | null | undefined> => new Set(words.split(' '))

const FILLER = set(
  [
    'find show search look looking for me all any every my mine our the a an that those these which who whom where what when some',
    'mail mails email emails message messages letter letters conversation conversations thread threads please i got get gets',
    'received receive recieved have has had did do does was were is are be been of in on at and or it its there they them',
    'to from with sent about regarding concerning re event events meeting meetings appointment appointments calendar',
    'everything something stuff things thing just only also can you could would help need want whats wheres ones',
    'zeig zeige zeigen finde finden such suche suchen alle alles meine mein meinen meiner meinem unsere die der das den dem des',
    'ein eine einen einer einem nachricht nachrichten brief unterhaltung unterhaltungen mit von und oder ich mir mich habe hab',
    'hat hatte haben bekommen erhalten gekriegt bekam welche welcher was wann wo wer bitte zum zur zu im am um auf in uber',
    'wegen bezuglich betreffend termin termine terminen veranstaltung veranstaltungen besprechung besprechungen gibt es ist',
    'sind war waren noch schon nur auch kann an gesendet geschickt verschickt geschrieben by this not last latest recent newest new',
    'aus anything everything nothing organized organised organizes hosted organisiert happening planned geplant',
  ].join(' '),
)
const ARTICLES = set('the a an any dem der den die einem einer einen ein eine')
const ME = set('me myself mir mich')

/** Both spellings `plain` may give a word with an umlaut: März as marz and maerz. */
const plainly = (word: string) => [plain(word), plain(spelledOut(word))]

/** Whether a word, as `plain` gives it, is one of the English or German TIME_WORDS `pick` picks. */
function timeWord(pick: (words: TimeWords) => string | undefined) {
  const sources = Object.values(TIME_WORDS).flatMap((words) => pick(words) ?? [])
  const pattern = new RegExp(`^(?:${[...new Set(sources.flatMap(plainly))].join('|')})$`)
  return (word: string | null | undefined) => word != null && pattern.test(word)
}

const isOne = timeWord((w) => w.one)
const NUMBERS = new Map(Object.values(TIME_WORDS).flatMap((w) => Object.entries(w.numbers).flatMap(([name, n]) => plainly(name).map((p) => [p, n] as const))))
const UNITS = (['day', 'week', 'month', 'year'] as const).map((unit) => [unit[0], timeWord((w) => w[unit])] as const)
const unitOf = (word: string | null) => UNITS.find(([, is]) => is(word))?.[0]
const [isToday, isTonight, isTomorrow, isDayAfterTomorrow, isYesterday, isDayBeforeYesterday] = (['today', 'tonight', 'tomorrow', 'dayAfterTomorrow', 'yesterday', 'dayBeforeYesterday'] as const).map((day) => timeWord((w) => w[day]))
const [isLast, isNext, isComing, isThis] = (['last', 'next', 'coming', 'this'] as const).map((which) => timeWord((w) => w[which]))
// "Heute morgen" is this morning, though "morgen" alone is tomorrow.
const PARTS_OF_DAY = new Set(['morgen', ...Object.values(TIME_WORDS).flatMap((w) => Object.keys(w.parts).flatMap(plainly))])
const isPartOfDay = (word: string | null) => PARTS_OF_DAY.has(word ?? '')
const TIME = [...UNITS.map(([, is]) => is), isToday, isTonight, isTomorrow, isDayAfterTomorrow, isYesterday, isDayBeforeYesterday, isLast, isNext, isComing, isThis]
// Month and weekday names in English and German, as the other words here are, also with "ae" for "ä" ("Maerz").
const namesOf = (kind: 'month' | 'weekday', full = false) =>
  new Map(['en', 'de'].flatMap((language) => [...namesIn(language, kind, { full })].flatMap(([name, i]) => [plain(name), plain(spelledOut(name))].map((folded) => [folded, i] as const))))
const MONTHS = namesOf('month')
// Abbreviations, and "may", which is a word too, only count as months after a word that announces a time.
const PLAIN_MONTHS = new Set([...namesOf('month', true).keys()].filter((name) => name !== 'may'))
// Weekdays only by their full names, as short ones are common words ("do", "sun").
const WEEKDAYS = namesOf('weekday', true)
const PAST = set('past recent')

const ATTACHED = set('attachment attachments attached anhang anhangen anhange angehangt pdf pdfs')
const FILES = new Set([...ATTACHED, ...set('file files datei dateien document documents dokument dokumente photo photos foto fotos picture pictures image images bild bilder')])
const WITHOUT = set('without ohne no not kein keine keinen keiner except')
const BULK = set('newsletter newsletters promotions werbung mailinglist mailinglists mailinglisten mailingliste')
const UNREAD = set('unread ungelesen ungelesene ungelesenen ungelesener')
const STARRED = set('starred flagged markiert markierte markierten important wichtig wichtige wichtigen')
const PLACES: Record<string, string> = {
  inbox: 'inbox',
  posteingang: 'inbox',
  archive: 'archive',
  archived: 'archive',
  archiv: 'archive',
  archiviert: 'archive',
  archivierte: 'archive',
  trash: 'trash',
  deleted: 'trash',
  papierkorb: 'trash',
  geloscht: 'trash',
  geloschte: 'trash',
  spam: 'spam',
  junk: 'spam',
  drafts: 'drafts',
  draft: 'drafts',
  entwurf: 'drafts',
  entwurfe: 'drafts',
  snoozed: 'snoozed',
  everywhere: 'anywhere',
  anywhere: 'anywhere',
  uberall: 'anywhere',
}
const SENT = set('sent wrote emailed mailed send gesendet geschickt verschickt geschrieben gemailt')
// Words before a lowercase "to"/"an" that make it mean a recipient ("sent to anna").
const TOWARDS = set('sent mail mails email emails message messages wrote written forwarded replied reply replies invitation invitations invite invites')
const SUBJECT = set('subject betreff titled called named')
// Words that end a name: any word this parser knows.
const KNOWN = new Set([...FILLER, ...ATTACHED, ...BULK, ...UNREAD, ...STARRED, ...PAST, ...Object.keys(PLACES), ...MONTHS.keys(), ...WEEKDAYS.keys(), ...set('since seit before after until till bis vor nach ago')])
const known = (word: string | null | undefined) => KNOWN.has(word) || TIME.some((is) => is(word))
// The operators of query.ts; anything else before a colon is an ordinary word.
const OPERATORS = set('from to cc bcc with subject has is before after since older_than newer_than in rfc822msgid label filename larger smaller size list deliveredto category')

// Words that say whose mail it is, and the operator each maps to.
const ROLES: Record<string, string> = { from: 'from', von: 'from', vom: 'from', by: 'from', to: 'to', an: 'to', with: 'with', mit: 'with', cc: 'cc' }

const monthStart = (year: number, month: number) => new Date(year, month, 1)
const weekOf = (d: Date) => startOfWeek(d, settings().weekStart)
const quoted = (value: string) => (/\s/.test(value) ? `"${value}"` : value)

/** One piece of the typed search: a ready-made `term`, a quoted `phrase`, or a word (`orig` as typed, `word` folded for comparison). */
export type Item = { term?: string; phrase?: string; orig?: string; word?: string; possessive?: boolean }
/** A time range read by `when`; `to` is the day after the range ends. */
export type Time = { from?: Date; to?: Date | null; newer?: string; older?: string; next: number }

/** Turns the text typed after `?` into a query; `read` is true when any of it was understood as more than plain words. */
export function understood(text: string, now = new Date()) {
  const items: Item[] = []
  for (const token of tokens(text.replace(/^\s*\?/, ''))) {
    // OR and a leading minus keep their usual meaning.
    if (token.raw === 'OR' || (token.key && token.value && OPERATORS.has(token.key)) || (!token.key && /^-[\p{L}\p{N}]/u.test(token.raw))) items.push({ term: token.raw })
    else if (!token.key && token.raw.replace(/^-/, '').startsWith('"')) items.push({ phrase: token.raw })
    else
      for (const piece of token.raw.split(/\s+/)) {
        // Strip surrounding punctuation but keep an address's @ and the dots inside dates and domains.
        const orig = piece.replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{N}]+$/gu, '')
        if (orig) items.push({ orig, word: plain(orig), possessive: /['’]s$/i.test(orig) })
      }
  }
  const today = startOfDay(now)
  const terms: string[] = []
  const used = new Set()
  const word = (i: number) => (items[i] && !used.has(i) ? (items[i].word ?? null) : null)
  const range = (from: Date | null | undefined, to: Date | null | undefined) => ([from && `after:${dayKey(from)}`, to && `before:${dayKey(to)}`].filter(Boolean) as string[])

  /** A number at item `i`, in digits or words: { n, next }. */
  const number = (i: number) => {
    const w = word(i)
    if (w == null) return null
    if (/^\d{1,3}$/.test(w)) return { n: +w, next: i + 1 }
    const n = isOne(w) ? 1 : NUMBERS.get(w)
    return n ? { n, next: i + 1 } : null
  }

  /** The weekday number (0 is Sunday) at `i`, or -1. */
  const weekday = (i: number) => WEEKDAYS.get(word(i) ?? '') ?? -1
  /** The month number (0 is January) at `i`, or -1. Abbreviations and "may" only count when `plainly`. */
  const month = (i: number, plainly: boolean) => {
    const found = MONTHS.get(word(i) ?? '') ?? -1
    return found >= 0 && (plainly || PLAIN_MONTHS.has(word(i) ?? '')) ? found : -1
  }
  const dayNumber = (i: number) => {
    const w = word(i)?.replace(/(st|nd|rd|th)$/, '')
    return w && /^\d{1,2}$/.test(w) && +w >= 1 && +w <= 31 ? +w : null
  }
  const yearAt = (i: number) => (/^(19|20)\d\d$/.test(word(i) ?? '') ? Number(word(i)) : null)
  /** Whether the month name at `i` is a first name (April, May, Jan, August, Mai) because a capitalised name follows. */
  const namedMonth = (i: number) => MONTHS.has(word(i) ?? '') && Boolean(items[i + 1]?.orig) && !used.has(i + 1) && /^\p{Lu}\p{L}*$/u.test((items[i + 1].orig as string)) && !known(items[i + 1].word) && yearAt(i + 1) == null

  /**
   * Reads a time expression starting at `i`: { from, to } (`to` the day after its end), or { newer } / { older } in
   * query.ts's 3d, 2w form. `next` is the index after it. `plainly` means the preceding words already announce a time.
   */
  function when(i: number, plainly = false): Time | null {
    let w = word(i)
    if (w == null) return null
    // Prepositions before a time: on, in, during, from.
    if (['in', 'im', 'on', 'am', 'during', 'wahrend', 'from', 'von', 'vom'].includes(w)) {
      // "From May Smith", "von Jan Müller" name a person, handled further down.
      if (['from', 'von', 'vom'].includes(w) && namedMonth(i + 1)) return null
      const after = when(ARTICLES.has(word(i + 1)) ? i + 2 : i + 1, true)
      return after ?? null
    }
    if (w === 'the' && word(i + 1) === 'day') {
      // the day before yesterday, the day after tomorrow
      if (word(i + 2) === 'before' && word(i + 3) === 'yesterday') return { from: addDays(today, -2), to: addDays(today, -1), next: i + 4 }
      if (word(i + 2) === 'after' && word(i + 3) === 'tomorrow') return { from: addDays(today, 2), to: addDays(today, 3), next: i + 4 }
    }
    if (w === 'day' && word(i + 1) === 'before' && word(i + 2) === 'yesterday') return { from: addDays(today, -2), to: addDays(today, -1), next: i + 3 }
    const partOfDay = (n: number) => (isPartOfDay(word(n)) ? n + 1 : n)
    if (isToday(w) || isTonight(w)) return { from: today, to: addDays(today, 1), next: partOfDay(i + 1) }
    if (isThis(w) && isPartOfDay(word(i + 1))) return { from: today, to: addDays(today, 1), next: i + 2 }
    if (isYesterday(w)) return { from: addDays(today, -1), to: today, next: partOfDay(i + 1) }
    if (isDayBeforeYesterday(w)) return { from: addDays(today, -2), to: addDays(today, -1), next: partOfDay(i + 1) }
    if (isTomorrow(w)) return { from: addDays(today, 1), to: addDays(today, 2), next: partOfDay(i + 1) }
    if (isDayAfterTomorrow(w)) return { from: addDays(today, 2), to: addDays(today, 3), next: partOfDay(i + 1) }

    // N days ago, vor N Tagen: that day, week, month or year.
    const count = number(w === 'vor' ? i + 1 : i)
    if (count) {
      const unit = unitOf(word(count.next))
      if (unit && (w === 'vor' || word(count.next + 1) === 'ago')) return { ...ago(count.n, unit), next: count.next + (w === 'vor' ? 1 : 2) }
    }
    // "older than N days", "more than / over N days ago", "älter als N Tage".
    if ((w === 'older' && word(i + 1) === 'than') || (w === 'alter' && word(i + 1) === 'als') || ((w === 'more' || w === 'over') && word(i + 1) === 'than') || (w === 'over' && number(i + 1))) {
      const from = w === 'over' && word(i + 1) !== 'than' ? i + 1 : i + 2
      const n = number(from)
      const unit = n && unitOf(word(n.next))
      if (unit) return { older: `${n.n}${unit}`, next: word(n.next + 1) === 'ago' ? n.next + 2 : n.next + 1 }
    }
    // "last/past/next/this" followed by a week, month, year, weekday or month name, or by N units.
    const which = isLast(w) ? 'last' : isNext(w) || isComing(w) ? 'next' : isThis(w) ? 'this' : PAST.has(w) ? 'past' : null
    if (which) {
      const n = number(i + 1)
      const unitAt = n ? n.next : i + 1
      const unit = unitOf(word(unitAt))
      if (unit && n && which !== 'this') {
        const k = n.n
        if (which === 'next') return { from: today, to: ahead(k, unit), next: unitAt + 1 }
        return { newer: `${k}${unit}`, next: unitAt + 1 }
      }
      if (unit && which === 'past') return { newer: `1${unit}`, next: unitAt + 1 }
      if (unit) {
        const found = calendarUnit(unit, which === 'last' ? -1 : which === 'next' ? 1 : 0)
        // A month named after the year: "last year in March".
        let at = unitAt + 1
        if (['in', 'im'].includes(word(at) ?? '')) at++
        const named = unit === 'y' ? month(at, true) : -1
        if (named >= 0) return { from: monthStart(found.from.getFullYear(), named), to: monthStart(found.from.getFullYear(), named + 1), next: at + 1 }
        return { ...found, next: unitAt + 1 }
      }
      const d = weekday(i + 1)
      if (d >= 0) {
        // "Last Friday" is before today, "this Friday" is today or later, "next Friday" is strictly after today.
        const forward = (d - today.getDay() + 7) % 7
        const at = which === 'last' ? addDays(today, -((today.getDay() - d + 7) % 7 || 7)) : addDays(today, which === 'next' ? forward || 7 : forward)
        return { from: at, to: addDays(at, 1), next: i + 2 }
      }
      const m = month(i + 1, true)
      if (m >= 0) {
        const year = which === 'next' ? (m > today.getMonth() ? today.getFullYear() : today.getFullYear() + 1) : which === 'last' ? (m < today.getMonth() ? today.getFullYear() : today.getFullYear() - 1) : today.getFullYear()
        return { from: monthStart(year, m), to: monthStart(year, m + 1), next: i + 2 }
      }
      return isComing(w) ? { from: today, to: null, next: i + 1 } : null
    }
    // A bare weekday means its most recent occurrence, today included.
    const d = weekday(i)
    if (d >= 0) {
      const at = addDays(today, -((today.getDay() - d + 7) % 7))
      return { from: at, to: addDays(at, 1), next: i + 1 }
    }
    // 1. Oktober, 1 October 2025, October 1st, März, March 2025.
    const date = dayNumber(i)
    if (date && month(i + 1, true) >= 0) return dayIn(month(i + 1, true), date, i + 2)
    const m = !plainly && namedMonth(i) ? -1 : month(i, plainly || yearAt(i + 1) != null || dayNumber(i + 1) != null)
    if (m >= 0) {
      const on = dayNumber(i + 1)
      if (on) return dayIn(m, on, i + 2)
      const year = yearAt(i + 1) ?? (m <= today.getMonth() ? today.getFullYear() : today.getFullYear() - 1)
      return { from: monthStart(year, m), to: monthStart(year, m + 1), next: yearAt(i + 1) ? i + 2 : i + 1 }
    }
    const year = yearAt(i)
    if (year) return { from: monthStart(year, 0), to: monthStart(year + 1, 0), next: i + 1 }
    // 2026-10-01, 1.10.2026
    const exact = items[i].orig && dayOf(items[i].orig)
    if (exact) return { from: exact, to: addDays(exact, 1), next: i + 1 }
    // German short date "3.10." means its latest occurrence. Only after a time word (vom, am, seit), since 12.50 alone is an amount.
    const short = plainly && items[i].orig?.match(/^(\d{1,2})\.(\d{1,2})$/)
    if (short && isDayOf(null, +short[2], +short[1])) return dayIn(+short[2] - 1, +short[1], i + 1)
    return null

    function dayIn(m: number, on: number, next: number) {
      let year = yearAt(next)
      if (year == null) year = new Date(today.getFullYear(), m, on) <= today ? today.getFullYear() : today.getFullYear() - 1
      const at = new Date(year, m, on)
      return { from: at, to: addDays(at, 1), next: year === yearAt(next) ? next + 1 : next }
    }
  }

  function ago(n: number, unit: string) {
    if (unit === 'd') return { from: addDays(today, -n), to: addDays(today, -n + 1) }
    if (unit === 'w') return { from: addDays(weekOf(today), -7 * n), to: addDays(weekOf(today), -7 * n + 7) }
    if (unit === 'm') return { from: monthStart(today.getFullYear(), today.getMonth() - n), to: monthStart(today.getFullYear(), today.getMonth() - n + 1) }
    return { from: monthStart(today.getFullYear() - n, 0), to: monthStart(today.getFullYear() - n + 1, 0) }
  }
  function ahead(n: number, unit: string) {
    if (unit === 'd') return addDays(today, n + 1)
    if (unit === 'w') return addDays(today, 7 * n + 1)
    if (unit === 'm') return new Date(today.getFullYear(), today.getMonth() + n, today.getDate() + 1)
    return new Date(today.getFullYear() + n, today.getMonth(), today.getDate() + 1)
  }
  function calendarUnit(unit: string, by: number) {
    if (unit === 'd') return { from: addDays(today, by), to: addDays(today, by + 1) }
    if (unit === 'w') return { from: addDays(weekOf(today), 7 * by), to: addDays(weekOf(today), 7 * by + 7) }
    if (unit === 'm') return { from: monthStart(today.getFullYear(), today.getMonth() + by), to: monthStart(today.getFullYear(), today.getMonth() + by + 1) }
    return { from: monthStart(today.getFullYear() + by, 0), to: monthStart(today.getFullYear() + by + 1, 0) }
  }

  /** The query terms for a time read by `when`; `how` is "in" or the since/after/before/until word that preceded it. */
  function timeTerms(t: Time, how = 'in') {
    if (t.newer) return [`newer_than:${t.newer}`]
    if (t.older) return [`older_than:${t.older}`]
    if (how === 'since') return range(t.from, null)
    if (how === 'after') return range(t.to ?? t.from, null)
    if (how === 'before') return range(null, t.from)
    if (how === 'until') return range(null, t.to ?? t.from)
    return range(t.from, t.to)
  }

  /** A person named at `i`: an address, a domain, or a name with the capitalised names after it. Returns { value, next } or { me }. */
  function someone(i: number) {
    const w = word(i)
    if (w == null || items[i].phrase) return items[i]?.phrase && !used.has(i) ? { value: items[i].phrase, next: i + 1 } : null
    if (ME.has(w)) return { me: true, next: i + 1 }
    const orig = (items[i].orig as string).replace(/['’]s$/i, '')
    if (/@|^[\w-]+(\.[\w-]+)+$/.test(orig) && !/^\d/.test(orig)) return { value: orig.toLowerCase(), next: i + 1 }
    // A month name followed by a surname is a person; a date such as 3.10.2026 is not.
    if ((known(w) && !namedMonth(i)) || /^\d+$/.test(w) || dayOf(orig)) return null
    const names = [orig]
    let next = i + 1
    while (word(next) != null && /^\p{Lu}\p{L}*$/u.test((items[next].orig as string).replace(/['’]s$/i, '')) && !known(word(next))) {
      names.push((items[next].orig as string).replace(/['’]s$/i, ''))
      next++
    }
    return { value: quoted(names.join(' ')), next }
  }

  const ownSent = (i: number) => {
    // Finds a "sent" verb within the next few words: "I sent", "I've sent", "ich … geschickt".
    for (let j = i + 1; j <= i + 5 && j < items.length; j++) if (SENT.has(word(j))) return j
    return -1
  }

  for (let i = 0; i < items.length; i++) {
    if (used.has(i)) continue
    const item = items[i]
    if (item.term) {
      terms.push(item.term)
      continue
    }
    if (item.phrase) {
      terms.push(item.phrase)
      continue
    }
    const { word: w, orig } = (item as { word: string, orig: string })
    const take = (next: number, ...found: string[]) => {
      terms.push(...found)
      for (let j = i; j < next; j++) used.add(j)
    }

    // Times, and since/after/before/until a time.
    const time = when(i)
    if (time) {
      take(time.next, ...timeTerms(time))
      continue
    }
    const how = ({ since: 'since', seit: 'since', ab: 'since', after: 'after', nach: 'after', before: 'before', vor: 'before', until: 'until', till: 'until', bis: 'until' } as Record<string, string>)[w]
    const then = how && when(i + 1, true)
    if (then) {
      take(then.next, ...timeTerms(then, how))
      continue
    }

    // Negated person: "not from Anna", "nicht von Anna", "except to Ben".
    if (['not', 'nicht', 'except', 'ohne', 'without'].includes(w) && ROLES[word(i + 1) ?? ''] && ROLES[word(i + 1) ?? ''] !== 'with') {
      const who = someone(i + 2)
      if (who && !who.me && (ROLES[word(i + 1) ?? ''] !== 'to' || /^[\p{Lu}@"]|@|\./u.test((items[i + 2].phrase ?? items[i + 2].orig as string)))) {
        take(who.next, `-${ROLES[word(i + 1) ?? '']}:${who.value}`)
        continue
      }
    }

    // "with" / "without" attachments, bulk, tasks or a star.
    if (['with', 'mit'].includes(w) || WITHOUT.has(w)) {
      const at = ARTICLES.has(word(i + 1)) ? i + 2 : i + 1
      if (FILES.has(word(at))) {
        take(at + 1, WITHOUT.has(w) ? '-has:attachment' : 'has:attachment')
        continue
      }
      if (BULK.has(word(at)) && WITHOUT.has(w)) {
        take(at + 1, '-is:bulk')
        continue
      }
      if (word(at) === 'mailing' && /^lists?$/.test(word(at + 1) ?? '') && WITHOUT.has(w)) {
        take(at + 2, '-is:bulk')
        continue
      }
      if (['task', 'tasks', 'aufgabe', 'aufgaben'].includes(word(at) ?? '')) {
        take(at + 1, WITHOUT.has(w) ? '-has:task' : 'has:task')
        continue
      }
      if ((word(at) === 'star' || word(at) === 'stern') && !WITHOUT.has(w)) {
        take(at + 1, 'is:starred')
        continue
      }
    }
    if (ATTACHED.has(w)) {
      take(i + 1, 'has:attachment')
      continue
    }
    if (BULK.has(w)) {
      take(i + 1, 'is:bulk')
      continue
    }
    if (w === 'mailing' && /^lists?$/.test(word(i + 1) ?? '')) {
      take(i + 2, 'is:bulk')
      continue
    }
    if (UNREAD.has(w)) {
      take(i + 1, 'is:unread')
      continue
    }
    if ((w === 'not' && word(i + 1) === 'read') || (w === 'nicht' && word(i + 1) === 'gelesen') || (['havent', 'didnt'].includes(w) && word(i + 1) === 'read')) {
      take(i + 2, 'is:unread')
      continue
    }
    if (STARRED.has(w)) {
      take(i + 1, 'is:starred')
      continue
    }
    if (PLACES[w] && !(w === 'draft' && word(i + 1) != null && !FILLER.has(word(i + 1)))) {
      take(i + 1, `in:${PLACES[w]}`)
      continue
    }

    // The user's own mail: "from me", "I sent", "sent mail", "gesendete".
    if ((w === 'i' || w === 'ich' || w === 'ive') && ownSent(i) >= 0) {
      const verb = ownSent(i)
      used.add(verb)
      take(i + 1, 'in:sent')
      // "I sent Ben", "I wrote Anna": addressed to that person.
      const who = w !== 'ich' && verb === i + 1 && someone(verb + 1)
      if (who && !who.me) {
        terms.push(`to:${who.value}`)
        for (let j = verb + 1; j < who.next; j++) used.add(j)
      }
      continue
    }
    if (w === 'sent' && ['mail', 'mails', 'messages', 'folder', 'items', 'to'].includes(word(i + 1) ?? '')) {
      take(i + 1, 'in:sent')
      continue
    }
    if (['gesendete', 'gesendeten', 'verschickte', 'verschickten'].includes(w)) {
      take(i + 1, 'in:sent')
      continue
    }

    // "subject", "betreff", "with the subject": the word or phrase after it.
    if (SUBJECT.has(w) || (['with', 'mit'].includes(w) && SUBJECT.has(word(i + 1)))) {
      const at = SUBJECT.has(w) ? i + 1 : i + 2
      const value = items[at]?.phrase ?? (word(at) != null && !known(word(at)) ? items[at].orig : null)
      if (value) {
        take(at + 1, `subject:${value}`)
        continue
      }
    }
    // People: from, to, with, between, cc. `by` is the index of the role word ("sent by" uses the "by").
    const by = w === 'sent' || w === 'written' || w === 'geschickt' ? (['by', 'von'].includes(word(i + 1) ?? '') ? i + 1 : -1) : i
    const role = ROLES[word(by) ?? '']
    if (role) {
      const who = someone(by + 1)
      // "an" and "to" before a lowercase word are not recipients ("how to pay") unless the mail was sent to someone.
      const named = who && (who.me || /^[\p{Lu}@"]|@|\./u.test((items[by + 1].phrase ?? items[by + 1].orig as string)))
      // Or directly after the sender: "from anna to bob".
      const afterFrom = used.has(by - 1) && /^(from|with|cc):/.test(terms.at(-1) ?? '')
      const toWhom = !['an', 'to'].includes(word(by) ?? '') || named || afterFrom || TOWARDS.has(word(by - 1)) || TOWARDS.has(items[by - 1]?.word)
      if (who && toWhom) {
        if (who.me) take(who.next, ...(role === 'from' ? ['in:sent'] : []))
        else take(who.next, `${role}:${who.value}`)
        continue
      }
    }
    if (w === 'between' || w === 'zwischen') {
      const one = someone(i + 1)
      const other = one && ['and', 'und', '&'].includes(word(one.next) ?? '') && someone(one.next + 1)
      if (one && other) {
        take(other.next, ...[one, other].filter((p) => !p.me).map((p) => `with:${p.value}`))
        continue
      }
    }
    // "Carla sent", "Ben wrote": from that person.
    if (/^\p{Lu}/u.test(orig) && !known(w) && ['sent', 'wrote', 'emailed', 'mailed', 'forwarded'].includes(word(i + 1) ?? '')) {
      take(i + 2, `from:${orig}`)
      continue
    }
    // "Anna's invoice": from Anna.
    if (item.possessive && /^\p{Lu}/u.test(orig)) {
      take(i + 1, `from:${orig.replace(/['’]s$/i, '')}`)
      continue
    }
    if (FILLER.has(w)) continue
    terms.push(stem(orig))
  }
  // Drop repeated terms, and ORs left at an end or doubled because a term next to them was removed.
  const joined = terms.filter((t, i) => t === 'OR' || terms.indexOf(t) === i)
  while (joined[0] === 'OR') joined.shift()
  while (joined.at(-1) === 'OR') joined.pop()
  const query = joined.filter((t, i) => t !== 'OR' || joined[i - 1] !== 'OR').join(' ')
  return { query: query || text.replace(/^\s*\?/, '').trim(), read: terms.some((t) => /^-?[a-z_]+:/.test(t)) }
}

/** Reduces a plural to a stem that also matches the singular (invoices, companies, passes, Rechnungen), since search matches word starts. */
function stem(word: string) {
  const w = word.replace(/['’]s$/i, '')
  if (/^\p{L}{5,}$/u.test(w)) {
    if (/ies$/i.test(w)) return w.slice(0, -3)
    if (/(ss|x|ch|sh|z)es$/i.test(w)) return w.slice(0, -2)
    if (/ungen$/i.test(w)) return w.slice(0, -2)
    if (/[^su]s$/i.test(w) && !/(ss|us|is|ous)$/i.test(w)) return w.slice(0, -1)
  }
  return w
}

/**
 * Rewrites Gmail operators in a model's search into Dispatch's: filename:, has:pdf and has:drive become has:attachment,
 * bulk categories become is:bulk, is:important becomes is:starred, older:/newer: become before:/after:, on: becomes that day.
 */
export function tidied(query: string) {
  const replaced = query
    .replace(/(^|\s)(-?)filename:("[^"]*"|\S+)/gi, '$1$2has:attachment')
    .replace(/(^|\s)(-?)has:(pdf|document|spreadsheet|presentation|drive|youtube|files?|attachments?|image|images|photos?)\b/gi, '$1$2has:attachment')
    .replace(/(^|\s)(-?)category:(promotions|updates|forums|social)\b/gi, '$1$2is:bulk')
    .replace(/(^|\s)(-?)is:important\b/gi, '$1$2is:starred')
    .replace(/(^|\s)(-?)older:(\S+)/gi, '$1$2before:$3')
    .replace(/(^|\s)(-?)newer:(\S+)/gi, '$1$2after:$3')
    .replace(/(^|\s)on:(\S+)/gi, (all: string, space: string, value: string) => {
      const at = dayOf(value)
      return at ? `${space}after:${dayKey(at)} before:${dayKey(addDays(at, 1))}` : all
    })
  return withoutRepeats(tokens(replaced).map((t) => t.raw))
}

/** Joins terms with spaces, dropping repeats except terms next to an OR (alternatives) and the ORs themselves. */
const withoutRepeats = (terms: string[]) => terms.filter((term, i) => term === 'OR' || terms.indexOf(term) === i || terms[i - 1] === 'OR' || terms[i + 1] === 'OR').join(' ')

