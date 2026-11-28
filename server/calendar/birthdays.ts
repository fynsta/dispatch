import { createHash } from 'node:crypto'
import { everyOwnAddress } from '../mail/identities.ts'
import { addressBooks } from '../contacts/addressbooks.ts'
import { birthdayParts } from '../contacts/details.ts'
import type { ContactRecord, Where } from '../contacts/duplicates.ts'
import { savedRecords } from '../contacts/saved.ts'
import { together } from '../contacts/together.ts'
import { fold } from '../text/fold.ts'
import { BIRTHDAY, BIRTHDAY_OF, NO_ALARM } from './events.ts'
import { clamped } from './rrule.ts'
import { contentText, escapeText } from '../text/contentlines.ts'
import { t } from '../text/words.ts'
import { phrase } from '../text/i18n.ts'
import { BIRTHDAYS } from './copy.ts'

const NAME = phrase('Birthdays')

type Born = ContactRecord & { details: { birthday: string } }
type Whose = { person: string; address: string | null }
export type Birthday = Whose & { name: string; birthday: string }

const hashed = (text: string) => createHash('sha1').update(text).digest('hex')
const nameDay = (record: Born) => `${fold(record.name)} ${record.details.birthday.slice(-5)}`

function whoseBirthday(born: Born[], own: Set<string | undefined>): (record: Born) => Whose | null {
  const addressed = born.filter((r) => r.addresses.length)
  const groups = together(new Map(addressed.flatMap((r) => r.addresses.map((a) => [a, { addresses: r.addresses }]))), own)
  const personOf = new Map(groups.flatMap((group) => group.map((a) => [a, group.toSorted()[0]])))
  const addressOf = (record: Born) => record.addresses.map((a) => personOf.get(a.toLowerCase())).find(Boolean) ?? null
  const addressByNameDay = new Map(addressed.flatMap((r) => (addressOf(r) ? [[nameDay(r), addressOf(r) as string]] : [])))
  return (record) => {
    if (record.addresses.length) {
      const address = addressOf(record)
      return address ? { person: address, address } : null
    }
    if (!record.name) return null
    const address = addressByNameDay.get(nameDay(record)) ?? null
    return { person: address ?? nameDay(record), address }
  }
}

export async function birthdaysByOwner(): Promise<Map<string, Birthday[]>> {
  const own = await everyOwnAddress()
  const accountOfBook = new Map(addressBooks().map((b) => [b.id, b.account]))
  const ownerOf = (place: Where) => place.account ?? (place.book && accountOfBook.get(place.book)) ?? BIRTHDAYS
  const born = (await savedRecords()).filter((r): r is Born => Boolean(r.details.birthday))
  const whose = whoseBirthday(born, own)
  const byOwner = new Map<string, Map<string, Birthday>>()
  for (const record of born) {
    const who = whose(record)
    if (!who) continue
    const owner = ownerOf(record.place)
    const theirs = byOwner.get(owner) ?? new Map<string, Birthday>()
    byOwner.set(owner, theirs)
    if (!theirs.has(who.person)) theirs.set(who.person, { ...who, name: record.name || who.person, birthday: record.details.birthday })
  }
  return new Map([...byOwner].map(([owner, theirs]) => [owner, [...theirs.values()]]))
}

export const birthdaysCalendar = () => ({ remote: BIRTHDAYS, name: t(NAME), color: null, writable: false })

export function resourcesOf(birthdays: Birthday[]) {
  const all = birthdays.map((b) => {
    const href = `birthday-${hashed(b.person).slice(0, 16)}`
    const ics = eventOf(href, b)
    return { href, etag: hashed(ics), ics }
  })
  return { cursor: hashed(all.map((r) => r.etag).join()), all }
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
