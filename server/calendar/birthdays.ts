import { createHash } from 'node:crypto'
import { everyOwnAddress } from '../mail/identities.ts'
import { birthdayParts } from '../contacts/details.ts'
import { savedContacts, unaddressed } from '../contacts/saved.ts'
import { together } from '../contacts/together.ts'
import { fold } from '../text/fold.ts'
import { BIRTHDAY, BIRTHDAY_OF, NO_ALARM } from './events.ts'
import { clamped } from './rrule.ts'
import { contentText, escapeText } from '../text/contentlines.ts'
import { t } from '../text/words.ts'
import { phrase } from '../text/i18n.ts'

export const BIRTHDAYS = 'birthdays'
const NAME = phrase('Birthdays')

type Birthday = { name: string; birthday: string; address: string | null }

export async function birthdays(): Promise<Birthday[]> {
  const own = await everyOwnAddress()
  const saved = await savedContacts()
  const found: Birthday[] = []
  for (const addresses of together(saved, own)) {
    const profile = addresses.map((a) => saved.get(a)).find((p) => p?.details?.birthday)
    const birthday = profile?.details?.birthday
    if (profile && birthday) found.push({ name: profile.name || addresses[0], birthday, address: addresses[0] })
  }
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

export async function calendars() {
  return (await birthdays()).length ? [{ remote: BIRTHDAYS, name: t(NAME), color: null, writable: false }] : []
}

export async function changes() {
  const all = (await birthdays()).map((b) => {
    const href = `birthday-${createHash('sha1').update(b.address ?? `${fold(b.name)} ${b.birthday}`).digest('hex').slice(0, 16)}`
    const ics = eventOf(href, b)
    return { href, etag: createHash('sha1').update(ics).digest('hex'), ics }
  })
  return { cursor: createHash('sha1').update(all.map((r) => r.etag).join()).digest('hex'), all }
}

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
    `RRULE:${clamped('FREQ=YEARLY', `${year ?? 2000}-${pad(month)}-${pad(day)}`)}`,
    `SUMMARY:${escapeText(name)}`,
    'TRANSP:TRANSPARENT',
    `${NO_ALARM}:TRUE`,
    `${BIRTHDAY}:${birthday}`,
    ...(address ? [`${BIRTHDAY_OF}:${address}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return contentText(lines)
}
