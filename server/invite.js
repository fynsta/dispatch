/*
 * Calendar invitations as mail carries them (iMIP, RFC 6047): an iCalendar part whose METHOD is REQUEST for an invitation,
 * CANCEL when it is called off, REPLY for a guest's answer, or PUBLISH for an event to note. Read as far as the reader shows
 * one, and answered with a REPLY that gives the guest's PARTSTAT, which the organizer's calendar takes in.
 */

const ANSWERS = { accepted: 'ACCEPTED', tentative: 'TENTATIVE', declined: 'DECLINED' }
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

/** iCalendar text as components: { name, lines: [{ name, params, value, raw }], children }. */
export function components(text) {
  const root = { name: 'ROOT', lines: [], children: [] }
  const stack = [root]
  // A line continues on the next one that starts with a space or a tab.
  for (const raw of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (!raw.trim()) continue
    const line = { ...contentLine(raw), raw }
    const here = stack.at(-1)
    if (line.name === 'BEGIN') {
      const child = { name: line.value.toUpperCase(), lines: [], children: [] }
      here.children.push(child)
      stack.push(child)
    } else if (line.name === 'END') {
      if (stack.length > 1) stack.pop()
    } else here.lines.push(line)
  }
  return root.children
}

/** NAME;PARAM=a;PARAM="b;c:d":value, where a colon or semicolon in quotes belongs to the parameter. */
function contentLine(raw) {
  const parts = []
  let quoted = false
  let start = 0
  let end = raw.length
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (c === '"') quoted = !quoted
    else if (!quoted && c === ';') (parts.push(raw.slice(start, i)), (start = i + 1))
    else if (!quoted && c === ':') {
      end = i
      break
    }
  }
  parts.push(raw.slice(start, end))
  const [name, ...params] = parts
  return {
    name: name.toUpperCase(),
    params: Object.fromEntries(params.map((p) => [p.slice(0, p.indexOf('=')).toUpperCase(), p.slice(p.indexOf('=') + 1).replace(/^"|"$/g, '')])),
    value: raw.slice(end + 1),
  }
}

const unescape = (value = '') => value.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c))
const first = (component, name) => component.lines.find((l) => l.name === name)
const text = (component, name) => unescape(first(component, name)?.value).trim()
const person = (line) => line && { name: line.params.CN && !line.params.CN.includes('@') ? line.params.CN : '', address: line.value.replace(/^mailto:/i, '').toLowerCase() }

/** The invitation in an iCalendar text, as the reader shows it; null if it holds no event. */
export function readInvite(ics) {
  const calendar = components(ics).find((c) => c.name === 'VCALENDAR')
  const events = calendar?.children.filter((c) => c.name === 'VEVENT') ?? []
  // A repeating event comes with its changed occurrences, which name the one they change; the event itself names none.
  const event = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0]
  if (!event) return null
  const zones = calendar.children.filter((c) => c.name === 'VTIMEZONE')
  const start = time(first(event, 'DTSTART'), zones)
  if (!start) return null
  const method = (first(calendar, 'METHOD')?.value ?? 'PUBLISH').toUpperCase()
  return {
    method,
    uid: text(event, 'UID'),
    sequence: Number(text(event, 'SEQUENCE')) || 0,
    summary: text(event, 'SUMMARY'),
    location: text(event, 'LOCATION'),
    description: text(event, 'DESCRIPTION'),
    start: start.at,
    end: time(first(event, 'DTEND'), zones)?.at ?? null,
    allDay: start.allDay,
    repeats: Boolean(first(event, 'RRULE')),
    cancelled: method === 'CANCEL' || text(event, 'STATUS').toUpperCase() === 'CANCELLED',
    organizer: person(first(event, 'ORGANIZER')) ?? null,
    attendees: event.lines.filter((l) => l.name === 'ATTENDEE').map((l) => ({ ...person(l), status: (l.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase() })),
  }
}

/**
 * A DTSTART or DTEND as { at, allDay }: a day alone is all day, as YYYY-MM-DD; a time in UTC, in a named zone, in a zone
 * the calendar defines itself (as Outlook does, with names like "W. Europe Standard Time") or floating, in this Mac's.
 */
export function time(line, zones = []) {
  const match = line?.value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
  if (!match) return null
  const [, y, mo, d, h, mi, s, utc] = match
  if (h === undefined) return { at: `${y}-${mo}-${d}`, allDay: true }
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
  if (utc) return { at: new Date(wall).toISOString(), allDay: false }
  const tzid = line.params.TZID?.replace(/^\//, '')
  const zone = tzid && zones.find((z) => text(z, 'TZID') === line.params.TZID)
  // A zone named as in the IANA database is read from it; one the calendar defines itself, by its own rules.
  const offset = (tzid && namedOffset(tzid, wall)) ?? (zone && definedOffset(zone, wall))
  // Without a zone it can read, the time is this Mac's.
  if (offset == null) return { at: new Date(+y, +mo - 1, +d, +h, +mi, +s).toISOString(), allDay: false }
  return { at: new Date(wall - offset).toISOString(), allDay: false }
}

/** How far ahead of UTC a wall time `wall` (its digits read as UTC) is in an IANA zone, in ms; undefined for a zone it does not know. */
function namedOffset(zone, wall) {
  let format
  try {
    format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
  } catch {
    return undefined
  }
  const offsetAt = (instant) => {
    const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((p) => [p.type, Number(p.value)]))
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - instant
  }
  // The offset at the wall time read as UTC is near enough to find the instant, and the offset there is the right one.
  return offsetAt(wall - offsetAt(wall))
}

/** The offset a VTIMEZONE gives a wall time: that of its STANDARD or DAYLIGHT part that began last before it. */
function definedOffset(zone, wall) {
  const year = new Date(wall).getUTCFullYear()
  let latest = null
  for (const part of zone.children.filter((c) => c.name === 'STANDARD' || c.name === 'DAYLIGHT')) {
    const to = offsetOf(text(part, 'TZOFFSETTO'))
    // Onsets are wall times too, so the two compare as they are, but for the hour that a change skips or repeats.
    for (const onset of [year - 1, year].map((y) => onsetIn(part, y)).filter((o) => o != null)) {
      if (onset <= wall && (!latest || onset > latest.onset)) latest = { onset, to }
    }
  }
  return latest?.to
}

const offsetOf = (value) => {
  const match = value.match(/^([+-])(\d{2})(\d{2})(\d{2})?$/)
  return match ? (match[1] === '-' ? -1 : 1) * ((+match[2] * 60 + +match[3]) * 60 + +(match[4] ?? 0)) * 1000 : 0
}

/** When a STANDARD or DAYLIGHT part begins in `year`, as a wall time read as UTC: by its yearly RRULE, or its DTSTART if it has none. */
function onsetIn(part, year) {
  const start = first(part, 'DTSTART')?.value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/)
  if (!start) return null
  const [, y, mo, d, h, mi, s] = start.map(Number)
  const rule = Object.fromEntries((first(part, 'RRULE')?.value ?? '').split(';').filter(Boolean).map((p) => p.split('=')))
  if (!rule.FREQ) return year === y ? Date.UTC(y, mo - 1, d, h, mi, s) : null
  if (rule.FREQ !== 'YEARLY' || year < y) return null
  const month = rule.BYMONTH ? +rule.BYMONTH - 1 : mo - 1
  const byDay = rule.BYDAY?.match(/^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/)
  let date = rule.BYMONTHDAY ? +rule.BYMONTHDAY : d
  if (byDay) {
    const weekday = DAYS.indexOf(byDay[2])
    const nth = +(byDay[1] ?? 1)
    if (nth > 0) date = 1 + ((weekday - new Date(Date.UTC(year, month, 1)).getUTCDay() + 7) % 7) + (nth - 1) * 7
    else {
      const last = new Date(Date.UTC(year, month + 1, 0))
      date = last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7) + (nth + 1) * 7
    }
  }
  return Date.UTC(year, month, date, h, mi, s)
}

/** Lines longer than 75 octets go on over the next ones, each starting with a space. */
function fold(line) {
  const out = []
  let rest = Buffer.from(line)
  while (rest.length > 75) {
    let cut = out.length ? 74 : 75
    // Not inside a UTF-8 character.
    while ((rest[cut] & 0xc0) === 0x80) cut--
    out.push(rest.subarray(0, cut).toString())
    rest = rest.subarray(cut)
  }
  out.push(rest.toString())
  return out.join('\r\n ')
}

const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/**
 * The answer to an invitation from `me` ({ name, address }): accepted, tentative or declined, as an iCalendar REPLY.
 * It repeats what names the event and its time, and the time zones that time is in.
 */
export function replyTo(ics, me, answer, now = new Date()) {
  const calendar = components(ics).find((c) => c.name === 'VCALENDAR')
  const event = calendar?.children.filter((c) => c.name === 'VEVENT').find((e) => !first(e, 'RECURRENCE-ID'))
  if (!event || !ANSWERS[answer]) throw new Error('There is no invitation to answer.')
  const kept = event.lines.filter((l) => ['UID', 'SEQUENCE', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'SUMMARY', 'ORGANIZER'].includes(l.name))
  const used = new Set(kept.map((l) => l.params.TZID).filter(Boolean))
  const zones = calendar.children.filter((z) => z.name === 'VTIMEZONE' && used.has(text(z, 'TZID')))
  const block = (c) => [`BEGIN:${c.name}`, ...c.lines.map((l) => l.raw), ...c.children.flatMap(block), `END:${c.name}`]
  const lines = [
    'BEGIN:VCALENDAR',
    'PRODID:-//Dispatch//Dispatch//EN',
    'VERSION:2.0',
    'METHOD:REPLY',
    ...zones.flatMap(block),
    'BEGIN:VEVENT',
    ...kept.map((l) => l.raw),
    `DTSTAMP:${stamp(now)}`,
    `ATTENDEE;PARTSTAT=${ANSWERS[answer]}${me.name ? `;CN="${me.name.replace(/"/g, "'")}"` : ''}:mailto:${me.address}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** The words a reply's subject and text use for an answer. */
export const ANSWER_WORDS = { accepted: 'Accepted', tentative: 'Tentatively accepted', declined: 'Declined' }

/** The iCalendar text among a parsed message's parts that is its invitation: the calendar part, else an attached .ics. */
export function inviteText(attachments) {
  const calendar = (a) => /^text\/calendar$/i.test(a.contentType) || /^application\/ics$/i.test(a.contentType) || /\.ics$/i.test(a.filename ?? '')
  const part = attachments.find((a) => calendar(a) && !a.filename) ?? attachments.find(calendar)
  return part ? part.content.toString('utf8') : null
}
