import { language, locale, t } from './i18n'

/** A time to snooze until or send at, with its name in the picker. */
export type Choice = { label: string; at: Date }

// Without a time of day, a day means its morning.
const MORNING = 8
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
// Sunday, Tues, Weds, Thurs: the names and abbreviations of the weekdays, not any word that starts like one (Wedding).
const WEEKDAY = 'sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?'
// The months' English and German names and abbreviations, not any word that starts like one (Mark, Mayor, Junior).
const MONTHS = [
  ['jan', 'january', 'januar'],
  ['feb', 'february', 'februar'],
  ['mar', 'march', 'mär', 'märz', 'mrz'],
  ['apr', 'april'],
  ['may', 'mai'],
  ['jun', 'june', 'juni'],
  ['jul', 'july', 'juli'],
  ['aug', 'august'],
  ['sep', 'sept', 'september'],
  ['oct', 'october', 'okt', 'oktober'],
  ['nov', 'november'],
  ['dec', 'december', 'dez', 'dezember'],
]
const monthOf = (name: string) => MONTHS.findIndex((names) => names.includes(name))
// Montag or Mo: German weekdays by their first two letters, Sunday first as in DAYS.
const TAGE = ['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa']
const LANGE_TAGE = 'sonntag|montag|dienstag|mittwoch|donnerstag|freitag|samstag'
// "So" and "Do" are English words too, so they are weekdays only where the app is German.
const wochentage = () => `${LANGE_TAGE}|${TAGE.filter((tag) => language() === 'de' || (tag !== 'so' && tag !== 'do')).join('|')}`
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const UNITS: [RegExp, number][] = [
  [/^(m|mins?|minutes?|minuten?)$/, MINUTE],
  [/^(h|hrs?|hours?|std|stunden?)$/, 60 * MINUTE],
  [/^(d|days?|tag|tagen?)$/, DAY],
  [/^(w|wks?|weeks?|wochen?)$/, 7 * DAY],
]
const PARTS: Record<string, number> = {
  morning: 8,
  noon: 12,
  afternoon: 13,
  evening: 18,
  tonight: 20,
  night: 20,
  // German: morgen früh, Freitag nachmittag, heute Abend.
  morgens: 8,
  früh: 8,
  vormittag: 10,
  vormittags: 10,
  mittag: 12,
  mittags: 12,
  nachmittag: 13,
  nachmittags: 13,
  abend: 18,
  abends: 18,
  nacht: 20,
}

/** `days` from `base`, at `hour`:`minute`. */
function on(base: Date, days: number, hour: number, minute = 0) {
  const date = new Date(base)
  date.setDate(date.getDate() + days)
  date.setHours(hour, minute, 0, 0)
  return date
}

/** The same time a month on, or on the last day of that month where it has no such day (31 January: 28 February). */
function monthAfter(date: Date) {
  const next = new Date(date)
  next.setDate(1)
  next.setMonth(next.getMonth() + 1)
  next.setDate(Math.min(date.getDate(), new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()))
  return next
}

const ahead = (now: Date, weekday: number) => (weekday - now.getDay() + 7) % 7 || 7

/** Where a snoozed conversation can go: later today while the day lasts, tomorrow, the weekend in the week, next week and next month. */
export function snoozeChoices(now = new Date()): Choice[] {
  const later = new Date(now)
  later.setHours(now.getHours() + 3, 0, 0, 0)
  const nextMonth = monthAfter(on(now, 0, MORNING))
  return [
    ...(later.getDate() === now.getDate() && later.getHours() <= 21 ? [{ label: t('Later today'), at: later }] : []),
    ...(now.getHours() < 16 ? [{ label: t('This evening'), at: on(now, 0, 18) }] : []),
    { label: t('Tomorrow'), at: on(now, 1, MORNING) },
    ...(now.getDay() >= 1 && now.getDay() <= 4 ? [{ label: t('This weekend'), at: on(now, ahead(now, 6), MORNING) }] : []),
    { label: t('Next week'), at: on(now, ahead(now, 1), MORNING) },
    { label: t('Next month'), at: nextMonth },
  ]
}

/** When a message can go: within the hour, tomorrow morning or afternoon, or Monday morning. */
export function sendChoices(now = new Date()): Choice[] {
  const choices = [
    { label: t('In an hour'), at: new Date(now.getTime() + 60 * MINUTE) },
    { label: t('Tomorrow morning'), at: on(now, 1, MORNING) },
    { label: t('Tomorrow afternoon'), at: on(now, 1, 13) },
    { label: t('Monday morning'), at: on(now, ahead(now, 1), MORNING) },
  ]
  return choices.filter((c, i) => !choices.slice(0, i).some((d) => d.at.getTime() === c.at.getTime()))
}

/** When a message comes back if nobody has answered it: tomorrow, in three days, next week or in two weeks, each in the morning. */
export function remindChoices(now = new Date()): Choice[] {
  const choices = [
    { label: t('Tomorrow'), at: on(now, 1, MORNING) },
    { label: t('In 3 days'), at: on(now, 3, MORNING) },
    { label: t('Next week'), at: on(now, ahead(now, 1), MORNING) },
    { label: t('In 2 weeks'), at: on(now, 14, MORNING) },
  ]
  return choices.filter((c, i) => !choices.slice(0, i).some((d) => d.at.getTime() === c.at.getTime()))
}

/**
 * A time as people type it: "in 2 hours", "3h", "tomorrow", "fri 3pm", "next week", "15:30", "3.11.", "3.11. 9:00",
 * "nov 3", "2026-11-03", and in German as well: "in 2 Stunden", "morgen 9 Uhr", "übermorgen", "Fr 15 Uhr",
 * "nächste Woche", "3. November". Null for what it cannot read, or for a time already past.
 */
export function parse(input: string, now = new Date()): Date | null {
  return read(input, now)?.at ?? null
}

/**
 * A time as `parse` reads it, and whether it gave a time of day or a day alone (whose morning `at` is). With `past`, a
 * day already begun or gone is read too, as an event or a task overdue may be: today, a day with its year, or a date
 * of the week gone by; an earlier date without a year is still next year's, and a time alone still the next time it
 * comes round. With `afternoon`, an hour from 1 to 7 without am, pm or Uhr is the afternoon's, as "call at 5" means.
 */
export function read(input: string, now = new Date(), { past = false, afternoon = false } = {}): { at: Date; timed: boolean } | null {
  let text = ` ${input.toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ')} `

  const relative = text.match(/^ (?:in )?(\d+(?:\.\d+)?|an?|eine[mnr]?) ?([a-z]+) $/)
  const unit = relative && UNITS.find(([pattern]) => pattern.test(relative[2]))?.[1]
  if (relative && unit) {
    const count = /^(an?|eine[mnr]?)$/.test(relative[1]) ? 1 : Number(relative[1])
    // Whole days keep the time of day, across a change to or from summer time too.
    const days = (count * unit) / DAY
    return Number.isInteger(days) ? { at: on(now, days, now.getHours(), now.getMinutes()), timed: false } : { at: new Date(now.getTime() + count * unit), timed: true }
  }

  const got: { day: Date | null; hour: number | null; minute: number; wrong?: boolean; exact?: boolean } = { day: null, hour: null, minute: 0 }
  const take = (pattern: RegExp, use: (match: RegExpMatchArray) => void) => {
    const match = text.match(pattern)
    if (!match) return
    use(match)
    text = text.replace(match[0], ' ')
  }
  const date = (year: number, month: number, day: number, yearGiven: boolean) => {
    // A day the month doesn't have, such as 31.2., would roll over into the next.
    const make = (y: number) => {
      const found = new Date(y, month, day, MORNING)
      return found.getMonth() === month && found.getDate() === day ? found : null
    }
    let found = make(year)
    if (!yearGiven) {
      // A date without a year that has passed this year means next year's, unless it is of the week gone by; the 29th of
      // February is the next leap year's, where this and next year have none.
      found = null
      for (let y = year; y <= year + 8 && !found; y++) {
        const candidate = make(y)
        if (candidate && (y > year || on(candidate, past ? 8 : 1, 0) > now)) found = candidate
      }
    }
    if (!found) return void (got.wrong = true)
    got.day = found
  }
  const fullYear = (y?: string) => (!y ? now.getFullYear() : y.length === 2 ? 2000 + Number(y) : Number(y))
  const month = `(${MONTHS.flat().join('|')})\\.?`

  // "in 2 days" or "in 3 Wochen" with a time after it: that many days on, at the time the rest says.
  take(/ (?:in )?(\d+|an?|eine[mnr]?) ?(d|days?|tage?n?|w|weeks?|wochen?) /, (m) => {
    const unit = UNITS.find(([pattern]) => pattern.test(m[2]))![1]
    const count = /^(an?|eine[mnr]?)$/.test(m[1]) ? 1 : Number(m[1])
    got.day = on(now, (count * unit) / DAY, MORNING)
  })
  take(/ (\d{4})-(\d{1,2})-(\d{1,2}) /, (m) => date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), true))
  take(/ (\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2})?)? /, (m) => date(fullYear(m[3]), Number(m[2]) - 1, Number(m[1]), Boolean(m[3])))
  take(/ (\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))? /, (m) => {
    const monthFirst = navigator.language === 'en-US'
    date(fullYear(m[3]), Number(monthFirst ? m[1] : m[2]) - 1, Number(monthFirst ? m[2] : m[1]), Boolean(m[3]))
  })
  take(new RegExp(` (\\d{1,2})(?:st|nd|rd|th|\\.)? ${month}(?: (\\d{4}))? `), (m) => date(fullYear(m[3]), monthOf(m[2]), Number(m[1]), Boolean(m[3])))
  take(new RegExp(` ${month} (\\d{1,2})(?:st|nd|rd|th)?(?: (\\d{4}))? `), (m) => date(fullYear(m[3]), monthOf(m[1]), Number(m[2]), Boolean(m[3])))
  take(/ (today|heute) /, () => (got.day = on(now, 0, MORNING)))
  take(/ übermorgen /, () => (got.day = on(now, 2, MORNING)))
  take(/ (tomorrow|tmrw?|morgen) /, () => (got.day = on(now, 1, MORNING)))
  take(/ (next week|nächste woche|kommende woche) /, () => (got.day = on(now, ahead(now, 1), MORNING)))
  take(/ ((this )?weekend|(am |dieses |(am )?kommenden )?wochenende) /, () => (got.day = on(now, ahead(now, 6), MORNING)))
  // Before the weekdays, which would take Monat for a Monday.
  take(/ (next month|nächsten monat|nächster monat|kommenden monat) /, () => {
    got.day = monthAfter(on(now, 0, MORNING))
  })
  take(new RegExp(` (?:next |on )?(${WEEKDAY}) `), (m) => (got.day = on(now, ahead(now, DAYS.indexOf(m[1].slice(0, 3))), MORNING)))
  take(new RegExp(` (?:nächste[nr]? |kommenden |am )?(${wochentage()})\\.? `), (m) => (got.day = on(now, ahead(now, TAGE.indexOf(m[1].slice(0, 2))), MORNING)))
  take(/ (?:at |um )?(\d{1,2})(?::(\d{2}))? ?(am|pm|uhr)? /, (m) => {
    const hour = Number(m[1])
    // 12 am is midnight and 12 pm noon; 13 pm is no time at all. 15 Uhr is the 24-hour clock's, and so is 05:00.
    const later = afternoon && !m[3] && m[2] === undefined && !m[1].startsWith('0') && hour >= 1 && hour <= 7
    got.hour = later ? hour + 12 : !m[3] || m[3] === 'uhr' ? hour : hour > 12 ? 24 : (hour % 12) + (m[3] === 'pm' ? 12 : 0)
    got.minute = Number(m[2] ?? 0)
    got.exact = Boolean(m[3]) || m[1].startsWith('0')
  })
  take(new RegExp(` (?:in the |this |am )?(${Object.keys(PARTS).join('|')}) `), (m) => {
    // An hour on a 12-hour clock after the evening or the afternoon is that part's: "evening at 8" is 20:00, "night at 11" 23:00.
    const part = PARTS[m[1]]
    if (got.hour !== null && !got.exact && part >= 13 && got.hour >= (part >= 20 ? 6 : 1) && got.hour <= 11) got.hour += 12
    got.hour ??= part
    if (m[1] === 'tonight') got.day ??= on(now, 0, MORNING)
  })

  const { day, hour, minute, wrong } = got
  // Anything left unread means the text was not a time.
  if (wrong || text.replace(/\b(at|on|in|um|am)\b/g, '').trim() || (!day && hour === null) || minute > 59 || (hour ?? 0) > 23) return null
  if (!day) {
    // A time alone is the next time it comes round.
    const today = on(now, 0, hour!, minute)
    return { at: today > now ? today : on(now, 1, hour!, minute), timed: true }
  }
  const result = new Date(day)
  if (hour !== null) result.setHours(hour, minute, 0, 0)
  return result > now || past ? { at: result, timed: hour !== null } : null
}

// A 12-hour clock says 2:05 PM, a 24-hour one 02:05, as the Mac does.
const twelveHour = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12
/** The time of day as the clock here says it. */
export const clock = (date: Date) => date.toLocaleTimeString(locale(), { hour: twelveHour ? 'numeric' : '2-digit', minute: '2-digit' })

/** When a message was sent, as its header says it: "Oct 29, 2:31 PM", with the year only for another year's. */
export function stamp(date: Date, now = new Date()) {
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  return `${date.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year })}, ${clock(date)}`
}

/** "Today, 15:00", "Tomorrow, 08:00", "Fri, 08:00" within the week, else with the date. */
export function describe(date: Date, now = new Date()) {
  const time = clock(date)
  const days = Math.round((on(date, 0, 0).getTime() - on(now, 0, 0).getTime()) / DAY)
  if (days === 0) return t('Today, {time}', { time })
  if (days === 1) return t('Tomorrow, {time}', { time })
  if (days > 1 && days < 7) return `${date.toLocaleDateString(locale(), { weekday: 'short' })}, ${time}`
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  return `${date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year })}, ${time}`
}

/** A new event as a line types it: what, when, for how long, where, and how it repeats (see repeatIn), or null. */
export type EventLine = { summary: string; location: string; start: Date | null; end: Date | null; allDay: boolean; repeat: string | null }

// In German as well: "für 1 Std", "für eine halbe Stunde", "von 10 bis 11:30 Uhr", "ganztägig", "um 12", "bei Rosa".
const LENGTH = / (?:for|für) (\d+(?:[.,]\d+)?|an?|half an?|(?:eine )?halbe|eine[mnr]?) ?(m|min\.?|mins?|minutes?|minuten?|h|hrs?|hours?|std\.?|stunden?|d|days?|tage?n?|w|wks?|weeks?|wochen?)(?= |$)/
const CLOCK = '\\d{1,2}(?::\\d{2})? ?(?:am|pm|uhr)?'
const RANGE = new RegExp(` (?:from |von )?(${CLOCK}) ?(?:-|–|to|until|till|bis) ?(${CLOCK})(?= |$)`)
const JOINS = new Set(['at', 'on', 'in', 'um', 'am', 'by', 'due', 'until', 'till', 'bis'])
// Where the event is: after a last "at", or in German "bei".
const PLACES = new Set(['at', 'bei'])

/**
 * A new event in a line, as "Lunch with Anna tomorrow 12:30 for 1h at Café Rosa": the longest run of words that is a
 * time (see `read`), how long after " for" or as a range ("10–11:30"), and where after a last " at" or "@". Without a
 * time of day it is all day; without a length an hour, or the day. Its start is null until the line gives a time.
 */
export function parseEvent(input: string, now = new Date()): EventLine {
  const typed = input.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  // "Every week" makes it repeat; "Daily standup" is its name.
  const found = repeatIn(typed)
  const repeat = found.repeat && !(found.rest.length === typed.length - 1 && found.rest.join(' ') === typed.slice(1).join(' ') && !EVERY_WORD.test(typed[0].toLowerCase())) ? found.repeat : null
  let text = ` ${(repeat ? found.rest : typed).join(' ')} `
  let length: number | null = null
  let until: string | null = null
  let allDay = false
  const lower = () => text.toLowerCase()
  const cut = (match: RegExpMatchArray, keep = ' ') => (text = text.slice(0, match.index!) + keep + text.slice(match.index! + match[0].length))

  const lasts = lower().match(LENGTH)
  if (lasts) {
    const count = /halb|half/.test(lasts[1]) ? 0.5 : /^(an?|eine[mnr]?)$/.test(lasts[1]) ? 1 : Number(lasts[1].replace(',', '.'))
    length = count * UNITS.find(([pattern]) => pattern.test(lasts[2].replace(/\.$/, '')))![1]
    cut(lasts)
  }
  const whole = lower().match(/ (?:all[ -]day|ganztägig|den ganzen tag)(?= |$)/)
  if (whole) (allDay = true), cut(whole)
  const range = lower().match(RANGE)
  // A range is two times, one of them at least with minutes, am, pm or Uhr, not two numbers, unless "von … bis" says so.
  if (range && (/:|am|pm|uhr/.test(range[1] + range[2]) || /^ von .* bis /.test(range[0]))) {
    until = range[2]
    cut(range, ` ${range[1]} `)
  }

  const words = text.trim().split(' ').filter(Boolean)
  const best = timeIn(words, now, Boolean(until))
  let rest = words
  let start: Date | null = null
  let end: Date | null = null
  if (best) {
    rest = best.rest
    start = best.at
    allDay ||= !best.timed
    if (allDay) {
      start = new Date(start.getFullYear(), start.getMonth(), start.getDate())
      end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + Math.max(1, Math.round((length ?? DAY) / DAY)))
    } else {
      const ends = until && read(until, start, { past: true })
      end = ends ? new Date(start.getFullYear(), start.getMonth(), start.getDate(), ends.at.getHours(), ends.at.getMinutes()) : new Date(start.getTime() + (length ?? 60 * MINUTE))
      // An end without am, pm or Uhr is the first time the clock shows it after the start: 9–5 ends at 17:00.
      const later = new Date(end.getTime() + 12 * 60 * MINUTE)
      if (end <= start && /^\d{1,2}(:\d{2})?$/.test(until!.trim()) && end.getHours() < 12 && later > start && later.getDate() === start.getDate()) end = later
      // A range that ends before it starts goes on past midnight.
      if (end <= start) end = new Date(end.getTime() + DAY)
    }
  }
  const at = rest.findLastIndex((w, i) => i > 0 && (PLACES.has(w.toLowerCase()) || w === '@' || (w.startsWith('@') && w.length > 1)))
  const place = at < 0 ? [] : rest[at].length > 1 && rest[at].startsWith('@') ? [rest[at].slice(1), ...rest.slice(at + 1)] : rest.slice(at + 1)
  const what = at < 0 ? rest : rest.slice(0, at)
  return { summary: what.join(' '), location: place.join(' '), start, end, allDay, repeat }
}

/**
 * The longest run of `words` that is a time (see `read`), with the words left without it: a word that joins the time to
 * the rest, as "at" in "lunch at 12", goes with the time. Null for words with no time in them.
 */
function timeIn(words: string[], now: Date, range = false): { at: Date; timed: boolean; rest: string[] } | null {
  let best: { from: number; to: number; at: Date; timed: boolean } | null = null
  for (let from = 0; from < words.length; from++) {
    for (let to = words.length; to > from; to--) {
      if (best && to - from <= best.to - best.from) break
      const run = words.slice(from, to)
      // A number alone is an hour after "at" or "um", or as the start of a range; else a count, as in "3 pizzas" or "chapter 5".
      if (run.length === 1 && /^\d{1,2}$/.test(run[0]) && !range && !['at', 'um'].includes(words[from - 1]?.toLowerCase())) continue
      const last = run.at(-1)!.toLowerCase()
      // A run doesn't end on a joining word, though "9 am" ends on a time.
      if (JOINS.has(run[0].toLowerCase()) || (JOINS.has(last) && !(last === 'am' && /^\d{1,2}(:\d{2})?$/.test(run.at(-2) ?? '')))) continue
      const found = read(run.join(' '), now, { past: true, afternoon: true })
      if (found) best = { from, to, ...found }
    }
  }
  if (!best) return null
  const joined = best.from > 0 && JOINS.has(words[best.from - 1].toLowerCase()) ? 1 : 0
  return { at: best.at, timed: best.timed, rest: [...words.slice(0, best.from - joined), ...words.slice(best.to)] }
}

/**
 * A new task as a line types it: what, when it is due (a day, or with `timed` a time on it), whether it is important, and
 * how it repeats, as an RRULE of FREQ and INTERVAL, or null.
 */
export type TaskLine = { title: string; due: Date | null; timed: boolean; important: boolean; repeat: string | null }

// English and German: "weeks", "Wochen", "täglich".
const FREQS: [RegExp, string][] = [
  [/^(d|days?|daily|tage?n?|täglich)$/, 'DAILY'],
  [/^(w|wks?|weeks?|weekly|wochen?|wöchentlich)$/, 'WEEKLY'],
  [/^(months?|monthly|monate?n?|monatlich)$/, 'MONTHLY'],
  [/^(y|yrs?|years?|yearly|annually|jahre?n?|jährlich)$/, 'YEARLY'],
]
// What starts a repeat: "every", or in German "jeden", "jede", "jedes" and "alle" (alle 2 Wochen).
const EVERY_WORD = /^(every|jede[nsr]?|alle)$/
const OTHER = /^(other|zweite[nr]?)$/

/**
 * How a line says a task repeats, and the words left without it: "daily", "weekly", "every day", "every 2 weeks", or
 * "every monday", which is weekly and leaves "monday" for the day it is first due; and in German, "täglich", "jede Woche",
 * "alle 2 Tage", "jeden Montag".
 */
function repeatIn(words: string[]): { repeat: string | null; rest: string[] } {
  for (let i = 0; i < words.length; i++) {
    const word = words[i].toLowerCase()
    const alone = /^(daily|weekly|monthly|yearly|annually|täglich|wöchentlich|monatlich|jährlich)$/.test(word) && FREQS.find(([p]) => p.test(word))
    if (alone) return { repeat: `FREQ=${alone[1]}`, rest: words.filter((_, j) => j !== i) }
    if (!EVERY_WORD.test(word) || i + 1 >= words.length) continue
    const count = /^\d+$/.test(words[i + 1]) ? Number(words[i + 1]) : OTHER.test(words[i + 1].toLowerCase()) ? 2 : 1
    const at = count > 1 || OTHER.test(words[i + 1].toLowerCase()) ? i + 2 : i + 1
    const unit = words[at]?.toLowerCase() ?? ''
    const freq = FREQS.find(([p]) => p.test(unit))?.[1]
    const rule = (f: string) => `FREQ=${f}${count > 1 ? `;INTERVAL=${count}` : ''}`
    if (freq) return { repeat: rule(freq), rest: [...words.slice(0, i), ...words.slice(at + 1)] }
    if (new RegExp(`^(${WEEKDAY}|${wochentage()})$`).test(unit)) return { repeat: rule('WEEKLY'), rest: [...words.slice(0, i), ...words.slice(at)] }
  }
  return { repeat: null, rest: words }
}

/**
 * A new task in a line, as "Send Anna the contract friday 10:00 !": the longest run of words that is a time is when it
 * is due, a day alone or a time on it; a "!" of its own, or before the first word, makes it important; "every week",
 * "daily" or "every monday" makes it repeat (see repeatIn).
 */
export function parseTask(input: string, now = new Date()): TaskLine {
  let important = false
  const typed = input
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .flatMap((w, i) => {
      if (/^!+$/.test(w)) return (important = true), []
      if (i === 0 && w.startsWith('!')) return (important = true), [w.replace(/^!+/, '')]
      return [w]
    })
  const { repeat, rest: words } = repeatIn(typed)
  const found = timeIn(words, now)
  // A task that repeats without a day starts today.
  if (!found) return { title: words.join(' '), due: repeat ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : null, timed: false, important, repeat }
  const due = found.timed ? found.at : new Date(found.at.getFullYear(), found.at.getMonth(), found.at.getDate())
  return { title: found.rest.join(' '), due, timed: found.timed, important, repeat }
}
