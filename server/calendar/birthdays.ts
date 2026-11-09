import { createHash } from 'node:crypto'
import { listAccounts } from '../accounts/accounts.ts'
import { identities } from '../accounts/identities.ts'
import { birthdayParts } from '../contacts/details.ts'
import { savedContacts, unaddressed } from '../contacts/pictures.ts'
import { together } from '../contacts/together.ts'
import { fold } from '../text/fold.ts'
import { BIRTHDAY, BIRTHDAY_OF, NO_ALARM } from './events.ts'
import { escapeText, fold as foldLine } from '../text/contentlines.ts'
import { t } from '../text/words.ts'
import { phrase } from '../text/i18n.ts'

/*
 * The Birthdays calendar, generated from the birthdays of saved contacts across all accounts and address books, with
 * each person once however many contacts they have. It is a calendar source for calendars.ts but built locally instead
 * of fetched. Google's own birthday calendar is skipped (gcal.ts) because it holds the same birthdays.
 */

export const BIRTHDAYS = 'birthdays'
const NAME = phrase('Birthdays')

type Birthday = { name: string; birthday: string; address: string | null }

/** Everyone with a known birthday; `address` is null for contacts without one. */
export async function birthdays(): Promise<Birthday[]> {
  const own = new Set((await Promise.all(listAccounts().map((a) => identities(a)))).flat().map((i) => i.email))
  const saved = await savedContacts()
  const found: Birthday[] = []
  for (const addresses of together(saved, own)) {
    const profile = addresses.map((a) => saved.get(a)).find((p) => p?.details?.birthday)
    const birthday = profile?.details?.birthday
    if (profile && birthday) found.push({ name: profile.name || addresses[0], birthday, address: addresses[0] })
  }
  // A contact without an address counts as the same person as one with an address when name and birthday day match.
  const known = new Set(found.map((b) => `${fold(b.name)} ${b.birthday.slice(-5)}`))
  for (const { name, details } of await unaddressed()) {
    if (!name || !details.birthday) continue
    const key = `${fold(name)} ${details.birthday.slice(-5)}`
    if (known.has(key)) continue
    known.add(key)
    found.push({ name, birthday: details.birthday, address: null })
  }
  return found
}

/** The source's single calendar, or none when no birthday is known. */
export async function calendars() {
  return (await birthdays()).length ? [{ remote: BIRTHDAYS, name: t(NAME), color: null, writable: false }] : []
}

/** Every birthday as one resource per person, in the shape calendars.ts stores; always the full set. */
export async function changes() {
  const all = (await birthdays()).map((b) => {
    const href = `birthday-${createHash('sha1').update(b.address ?? `${fold(b.name)} ${b.birthday}`).digest('hex').slice(0, 16)}`
    const ics = eventOf(href, b)
    return { href, etag: createHash('sha1').update(ics).digest('hex'), ics }
  })
  return { cursor: createHash('sha1').update(all.map((r) => r.etag).join()).digest('hex'), all }
}

/**
 * A yearly all-day event starting in the birth year (2000 when unknown). A 29 February birthday falls on the last day of
 * February in other years. It is transparent and has no alarm.
 */
function eventOf(uid: string, { name, birthday, address }: Birthday) {
  const { year, month, day } = birthdayParts(birthday)
  const pad = (n: number) => String(n).padStart(2, '0')
  const start = `${year ?? 2000}${pad(month)}${pad(day)}`
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Dispatch//Birthdays//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTAMP:20000101T000000Z',
    `DTSTART;VALUE=DATE:${start}`,
    month === 2 && day === 29 ? 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1' : 'RRULE:FREQ=YEARLY',
    `SUMMARY:${escapeText(name)}`,
    'TRANSP:TRANSPARENT',
    `${NO_ALARM}:TRUE`,
    `${BIRTHDAY}:${birthday}`,
    ...(address ? [`${BIRTHDAY_OF}:${address}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(foldLine).join('\r\n') + '\r\n'
}
