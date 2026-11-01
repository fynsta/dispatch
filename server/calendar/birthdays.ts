import { createHash } from 'node:crypto'
import { listAccounts } from '../accounts/accounts.ts'
import { identities } from '../accounts/identities.ts'
import { birthdayParts } from '../contacts/details.ts'
import { savedContacts, unaddressed } from '../contacts/pictures.ts'
import { together } from '../contacts/together.ts'
import { fold } from '../fold.ts'
import { BIRTHDAY, BIRTHDAY_OF, NO_ALARM } from './events.ts'
import { escapeText, fold as foldLine } from './ical.ts'
import { phrase, t } from '../words.ts'

/*
 * The Birthdays calendar: one for every account and address book, of the birthdays their saved contacts keep, each person
 * once however many contacts they have, and the account's own as Google keeps it. It is a source of calendars.ts's, as an
 * account's calendars are, but made here from the contacts rather than fetched; Google's own birthday events are left out
 * of its calendars (gcal.ts), as they are the same birthdays.
 */

export const BIRTHDAYS = 'birthdays'
const NAME = phrase('Birthdays')

type Birthday = { name: string; birthday: string; address: string | null }

/**
 * Everyone whose birthday is known, each { name, birthday, address }, `address` null for someone known without one.
 */
export async function birthdays(): Promise<Birthday[]> {
  const own = new Set((await Promise.all(listAccounts().map((a) => identities(a)))).flat().map((i) => i.email))
  const saved = await savedContacts()
  const found: Birthday[] = []
  for (const addresses of together(saved, own)) {
    const profile = addresses.map((a) => saved.get(a)).find((p) => p?.details?.birthday)
    const birthday = profile?.details?.birthday
    if (profile && birthday) found.push({ name: profile.name || addresses[0], birthday, address: addresses[0] })
  }
  // Someone without an address is the same person as one with it by their name and birthday.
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

/**
 * The source's one calendar, while anyone's birthday is known; none, else.
 */
export async function calendars() {
  return (await birthdays()).length ? [{ remote: BIRTHDAYS, name: t(NAME), color: null, writable: false }] : []
}

/**
 * The birthdays as calendars.ts keeps a calendar's resources, one for each person, all of them each time.
 */
export async function changes() {
  const all = (await birthdays()).map((b) => {
    const href = `birthday-${createHash('sha1').update(b.address ?? `${fold(b.name)} ${b.birthday}`).digest('hex').slice(0, 16)}`
    const ics = eventOf(href, b)
    return { href, etag: createHash('sha1').update(ics).digest('hex'), ics }
  })
  return { cursor: createHash('sha1').update(all.map((r) => r.etag).join()).digest('hex'), all }
}

/**
 * A birthday as a day each year from the year they were born, or from 2000 where it isn't known; born on the 29th of
 * February, on the last day of February. It takes up no time and reminds of nothing.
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
