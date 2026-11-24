// What both demo backends' seeding shares (seed.mjs, and providers/backend.mjs for PROVIDERS=1): the backend's API, waiting
// for what Docker or the backend is still starting, the seed's days, its messages' content and invitations, and its
// `settings`, `ai`, `voice` and `feeds`.
import { addDays, dayKey } from '../../server/text/dates.ts'
import { cn, stamp } from '../../server/calendar/ical.ts'
import { escapeText } from '../../server/text/contentlines.ts'
import { personIn } from '../../server/text/addresses.ts'

const { DEMO_PORT, DEMO_TOKEN, DEMO_AI, DEMO_FEEDS } = process.env

export async function api(path, body, method = 'POST') {
  const response = await fetch(`http://127.0.0.1:${DEMO_PORT}/api/${path}`, { method, headers: { 'x-dispatch-token': DEMO_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

/** `attempt()`, tried again every `wait` ms while it throws, as servers take a few seconds to start, up to `tries` times. */
export async function retry(attempt, { tries = 40, wait = 1000 } = {}) {
  for (let tried = 0; ; tried++) {
    try {
      return await attempt()
    } catch (e) {
      if (tried >= tries) throw e
      await new Promise((r) => setTimeout(r, wait))
    }
  }
}

/** The demo's Dovecot, on DEMO_IMAP, for `imapAs` (test/mail-servers.ts). */
export const DOVECOT = { host: 'localhost', port: Number(process.env.DEMO_IMAP) }

/**
 * The midnight a seed's `day`s count from: today, or with `"midweek": true` this week's Wednesday (the week as the
 * calendar shows it, Sunday to Saturday), so a week view holds the days -3 to 3 whatever day it is filmed on.
 */
export const dayZero = (seed) => addDays(new Date(), seed.midweek ? 3 - new Date().getDay() : 0)

/** `day` days after the midnight `zero`, at `at` (HH:MM) here. */
export function dayAt(zero, day, at = '00:00') {
  const [h, m] = at.split(':').map(Number)
  const date = addDays(zero, day)
  date.setHours(h, m)
  return date
}

/** When a seed's task or reminder is due: never without a `day`; its day zero's `day` days on, as YYYY-MM-DD, or at `at` (HH:MM) here as an ISO time. */
export function dueOf(seed, day, at) {
  if (day == null) return null
  return at ? dayAt(dayZero(seed), day, at).toISOString() : dayKey(addDays(dayZero(seed), day))
}

const crlf = (text = '') => text.replace(/\r?\n/g, '\r\n')
const icsDay = (date) => dayKey(date).replaceAll('-', '')

/** An iCalendar time from `zero`: `day` days on, at `at` (HH:MM) here, for `minutes`; or all day, for `days`. */
export function when({ day = 0, at, minutes = 60, days = 1 }, zero) {
  if (!at) return [`DTSTART;VALUE=DATE:${icsDay(addDays(zero, day))}`, `DTEND;VALUE=DATE:${icsDay(addDays(zero, day + days))}`]
  const start = dayAt(zero, day, at)
  return [`DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(+start + minutes * 60_000))}`]
}

/**
 * An event as iCalendar, its time as `when` takes it from `zero`: { uid, sequence (the organizer's number for an update),
 * summary, location, description, comment, rrule, transparent, attendees: [{ address, name, status, rsvp }], organizer
 * (an address) and `organizerName`, status }.
 */
export function vevent(e, zero, method) {
  const lines = [`UID:${e.uid ?? crypto.randomUUID()}`, `DTSTAMP:${stamp(new Date())}`, ...when(e, zero), `SUMMARY:${escapeText(e.summary)}`]
  if (e.sequence) lines.push(`SEQUENCE:${e.sequence}`)
  if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`)
  if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`)
  if (e.comment) lines.push(`COMMENT:${escapeText(e.comment)}`)
  if (e.rrule) lines.push(`RRULE:${e.rrule}`)
  if (e.transparent) lines.push('TRANSP:TRANSPARENT')
  if (e.status) lines.push(`STATUS:${e.status}`)
  if (e.organizer) lines.push(`ORGANIZER${cn(e.organizerName)}:mailto:${e.organizer}`)
  for (const a of e.attendees ?? []) lines.push(`ATTENDEE;PARTSTAT=${a.status ?? 'NEEDS-ACTION'}${a.rsvp ? ';RSVP=TRUE' : ''}${cn(a.name)}:mailto:${a.address}`)
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch demo//EN', ...(method ? [`METHOD:${method}`] : []), 'BEGIN:VEVENT', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n'
}

/**
 * A seed message's calendar part ({ method, text }), from its `invite` (an event as the calendars have it, sent by its
 * `from` to `to`, { name, email }, with its `method`, REQUEST unless it says) or its `calendar` (an iCalendar text).
 */
export function calendarOf(m, to, zero) {
  const method = m.invite?.method ?? 'REQUEST'
  const sender = personIn(m.from ?? '')
  const text = m.invite ? vevent({ organizer: sender.address, organizerName: sender.name, attendees: [{ address: to.email, name: to.name, rsvp: true }], ...m.invite }, zero, method) : m.calendar
  return text && { method, text }
}

/** A seed message's IMAP flags: `seen` (a message filed in a `folder`, a draft or one sent is seen too), `draft`, `starred`, `answered`. */
export const flagsOf = (m) => [...(m.seen || m.folder || m.draft || m.sent ? ['\\Seen'] : []), ...(m.draft ? ['\\Draft'] : []), ...(m.starred ? ['\\Flagged'] : []), ...(m.answered ? ['\\Answered'] : [])]

/**
 * A seed message's content, as rawMessage takes it ({ contentType, body }): its `text` (left out when it has `html` alone), with `html` beside it (and
 * `images`, the HTML's own parts: each a `cid`, its `type` and its `base64` or `text`), `calendar` ({ method, text }) as a
 * part beside them too, and `attachments`, each a `filename`, its `type` and its `text` or `base64`.
 */
export function contentOf({ text = '', html, images, calendar, attachments = [] }) {
  const parts = text || !html ? [['text/plain; charset=utf-8', text]] : []
  if (html && images?.length) {
    const related = ['--related', 'Content-Type: text/html; charset=utf-8', '', html]
    for (const image of images) related.push('--related', `Content-Type: ${image.type}`, `Content-ID: <${image.cid}>`, 'Content-Transfer-Encoding: base64', '', image.base64 ?? Buffer.from(image.text).toString('base64'))
    parts.push(['multipart/related; boundary="related"', [...related, '--related--'].join('\n')])
  } else if (html) parts.push(['text/html; charset=utf-8', html])
  if (calendar) parts.push([`text/calendar; charset=utf-8; method=${calendar.method}`, calendar.text])
  const [contentType, body] = parts.length === 1 ? [parts[0][0], crlf(parts[0][1])] : ['multipart/alternative; boundary="seed"', [...parts.flatMap(([type, part]) => ['--seed', `Content-Type: ${type}`, '', crlf(part)]), '--seed--', ''].join('\r\n')]
  if (!attachments.length) return { contentType, body }
  const files = attachments.flatMap((a) => ['--files', `Content-Type: ${a.type ?? 'application/octet-stream'}; name="${a.filename}"`, `Content-Disposition: attachment; filename="${a.filename}"`, 'Content-Transfer-Encoding: base64', '', a.base64 ?? Buffer.from(a.text ?? '').toString('base64')])
  return { contentType: 'multipart/mixed; boundary="files"', body: ['--files', `Content-Type: ${contentType}`, '', body, ...files, '--files--', ''].join('\r\n') }
}

/**
 * The seed's Settings once the account is there: `settings`, more of them as the app saves them, such as `searches`;
 * `ai`, Settings → AI on with Anthropic, which ai-stub.mjs stands in for, a made-up key and `style`; `voice`, dictation
 * through Whisper, which ai-stub.mjs stands in for too, in `languages`; and `feeds`, followed as feeds.mjs serves them:
 * { title, folder, items: [{ title, text or html, author, minutesAgo, seen, starred, later }] }, those `later` fetched as
 * new after following it, and one `"followed": false` only served, for the driver to follow; `feedFolders`, folders of
 * feeds with nothing in them yet.
 */
export async function seedSettings(seed) {
  if (seed.settings) await api('settings', seed.settings)
  if (seed.ai) await api('ai', { on: true, provider: 'anthropic', url: DEMO_AI, key: 'sk-ant-demo-4f2a', style: seed.ai.style ?? '' }, 'PUT')
  if (seed.voice) await api('voice', { on: true, engine: 'whisper', languages: seed.voice.languages ?? ['en', 'de'] }, 'PUT')
  if (!seed.feeds?.length && !seed.feedFolders?.length) return
  await api('settings', { feeds: true })
  for (const name of seed.feedFolders ?? []) await api('feeds/folders', { name })
  for (const [n, feed] of (seed.feeds ?? []).entries()) {
    if (feed.followed === false) continue
    // The feeds' site starts beside the backend, so the first tries may find it not yet there.
    const { id } = await retry(() => api('feeds', { url: `${DEMO_FEEDS}/${n}/feed.xml` }), { tries: 20, wait: 500 })
    if (feed.folder) await api(`feeds/${id}`, { folder: feed.folder }, 'PATCH')
    if (feed.items.some((i) => i.later)) await api('feeds/refresh', { id })
    const { messages } = await api(`messages?account=feeds&folder=${id}`, undefined, 'GET')
    for (const flag of ['seen', 'starred']) {
      const items = messages.filter((m) => feed.items.find((i) => i.title === m.subject)?.[flag]).map((m) => ({ accountId: 'feeds', folder: id, uid: m.uid }))
      if (items.length) await api('flag', { items, flag, value: true })
    }
  }
}
