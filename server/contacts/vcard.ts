import { randomUUID } from 'node:crypto'
import { components, escapeText, fold, quotedPrintable, unescape } from '../calendar/ical.ts'
import { isAddress } from '../mail/addresses.ts'
import { birthdayParts, cleanDetails, PHONE_KINDS, PLACE_KINDS } from './details.ts'
import type { ContactDetails, Phone, Place } from './details.ts'

/*
 * vCard (RFC 2426 and 6350), as CardDAV address books keep contacts: read for who someone is, and written for Save to
 * contacts. Its lines are iCalendar's, so ical.js reads them; a property may come in a group (`item1.EMAIL`), as Apple
 * writes them, which is left off.
 */

/**
 * The contacts in vCard text, each as { uid, name, addresses, organization, department, title, photo, details }: `addresses`
 * lowercased, the preferred first; `photo` { type, data } when the card carries it, { url } when it points to it; `details`
 * as details.ts has them. Cards without an address are left out, as Dispatch knows people by their address, but for those
 * with a birthday, which the Birthdays calendar shows.
 */
export function readCards(text: string) {
  return components(text)
    .filter((c) => c.name === 'VCARD' && !isGroup(linesOf(c)))
    .map(readCard)
    .filter((card) => card.addresses.length || (card.name && card.details.birthday))
}

export type Line = import('../calendar/ical.ts').Line
export type Component = import('../calendar/ical.ts').Component
export type Photo = { type: string; data: Buffer } | { url: string }
/** A contact's picture as a queued merge keeps it: its bytes in base64. */
export type Picture = { type: string; data: string }

/** A picture as an answer gives it, or null where there is none. */
export async function pictureFrom(response: Response): Promise<Picture | null> {
  if (!response.ok) return null
  return { type: response.headers.get('content-type') ?? 'image/jpeg', data: Buffer.from(await response.arrayBuffer()).toString('base64') }
}
/** `updated`, when the card last changed, as its REV says, an ISO time. */
export type Card = { uid: string | null; name: string; addresses: string[]; organization: string | null; department: string | null; title: string | null; photo: Photo | null; details: ContactDetails; updated: string | null }

const isGroup = (lines: Line[]) => lines.some((l) => (l.name === 'KIND' || l.name === 'X-ADDRESSBOOKSERVER-KIND') && l.value.trim().toLowerCase() === 'group')

/**
 * A card's lines without their groups, and with vCard 2.1's QUOTED-PRINTABLE values read.
 */
const linesOf = (card: Component): Line[] =>
  card.lines.map((l) => {
    const encoded = /^QUOTED-PRINTABLE$/i.test(l.params.ENCODING ?? '') || /\bQUOTED-PRINTABLE\b/i.test(l.params.TYPE ?? '')
    return { ...l, name: l.name.slice(l.name.lastIndexOf('.') + 1), ...(encoded && { value: quotedPrintable(l.value, l.params.CHARSET) }) }
  })

function readCard(card: Component): Card {
  const lines = linesOf(card)
  const all = (name: string) => lines.filter((l) => l.name === name)
  const value = (name: string) => unescape(all(name)[0]?.value ?? '').trim()
  // N is family;given;additional;prefixes;suffixes, for a card without FN.
  const [family = '', given = ''] = parts(all('N')[0]?.value ?? '')
  const preferred = (l: Line) => /\bpref\b/i.test(l.params.TYPE ?? '') || l.params.PREF === '1'
  const emails = all('EMAIL').toSorted((a, b) => Number(preferred(b)) - Number(preferred(a)))
  const addresses = [...new Set(emails.map((l) => l.value.replace(/^mailto:/i, '').trim().toLowerCase()).filter(isAddress))]
  const [organization = '', department = ''] = parts(all('ORG')[0]?.value ?? '')
  return {
    uid: value('UID') || null,
    // A card of a company may have its organisation for a name only.
    name: value('FN') || [given, family].filter(Boolean).join(' ') || organization,
    addresses,
    organization: organization || null,
    department: department || null,
    title: value('TITLE') || null,
    updated: revOf(value('REV')),
    photo: photoOf(all('PHOTO')[0]),
    details: cleanDetails({
      phones: all('TEL').map(phoneOf),
      places: all('ADR').map(placeOf),
      birthday: all('BDAY')[0]?.value,
      websites: all('URL').map((l) => unescape(l.value)),
      notes: value('NOTE'),
    }),
  }
}

/** A REV as an ISO time, written in vCard's basic form (20261101T120000Z) or the extended one; null where it isn't a time. */
function revOf(rev: string): string | null {
  const m = rev.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):?(\d{2}):?(\d{2})?)?/)
  if (!m) return null
  const [, y, mo, d, h = '00', mi = '00', s = '00'] = m
  const time = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}${/Z$/i.test(rev) || !m[4] ? 'Z' : ''}`)
  return Number.isNaN(time.getTime()) ? null : time.toISOString()
}

/** The kind a TEL or ADR line's TYPE says, of `kinds`; `other` for none of them. */
const kindOf = <K extends string>(line: Line, kinds: K[]): K => {
  const types = String(line.params.TYPE ?? '').toLowerCase().split(/[,\s]+/)
  if ((kinds as string[]).includes('mobile') && types.some((t) => t === 'cell' || t === 'iphone' || t === 'mobile')) return 'mobile' as K
  return kinds.find((k) => types.includes(k)) ?? ('other' as K)
}
const phoneOf = (line: Line): Phone => ({ kind: kindOf(line, PHONE_KINDS), value: line.value.replace(/^tel:/i, '') })
// ADR is post office box;extended address;street;locality;region;postal code;country.
const placeOf = (line: Line): Place => {
  const [, extended = '', street = '', city = '', region = '', postalCode = '', country = ''] = parts(line.value)
  return { kind: kindOf(line, PLACE_KINDS), street: [street, extended].filter(Boolean).join('\n'), city, region, postalCode, country }
}

/**
 * The groups in vCard text, each as { uid, name, members }: vCard 4's KIND:group with MEMBER, or Apple's
 * X-ADDRESSBOOKSERVER-KIND:group with X-ADDRESSBOOKSERVER-MEMBER, as iCloud keeps them. A member is the UID of another
 * card (`urn:uuid:…`) or an address (`mailto:…`): `members` keeps each as { uid } or { address }.
 */
export function readGroups(text: string) {
  return components(text)
    .filter((c) => c.name === 'VCARD')
    .map(linesOf)
    .filter(isGroup)
    .map((lines) => {
      const value = (name: string) => unescape(lines.find((l) => l.name === name)?.value ?? '').trim()
      const members = lines
        .filter((l) => l.name === 'MEMBER' || l.name === 'X-ADDRESSBOOKSERVER-MEMBER')
        .map((l) => l.value.trim())
        .map((v) => (/^mailto:/i.test(v) ? { address: v.slice(7).toLowerCase() } : { uid: v.replace(/^urn:uuid:/i, '') }))
      return { uid: value('UID') || null, name: value('FN') || value('N').replace(/;+$/, ''), members }
    })
    .filter((g) => g.name)
}

/** A structured value's parts, split at unescaped semicolons. */
const parts = (value: string) => value.split(/(?<!\\);/).map((p) => unescape(p).trim())

/**
 * A picture as vCard 3 gives it, base64 with its TYPE, or as vCard 4 does, a data: URI or another address.
 */
function photoOf(line: Line | undefined): Photo | null {
  if (!line?.value) return null
  const data = line.value.match(/^data:([^;,]+)?(;base64)?,(.*)$/s)
  if (data) return data[2] ? { type: data[1] || 'image/jpeg', data: Buffer.from(data[3], 'base64') } : null
  if (/^b$|^base64$/i.test(line.params.ENCODING ?? '')) {
    const type = (line.params.TYPE ?? 'jpeg').toLowerCase().replace(/^jpg$/, 'jpeg')
    return { type: type.includes('/') ? type : `image/${type}`, data: Buffer.from(line.value.replace(/\s/g, ''), 'base64') }
  }
  return /^https?:\/\//i.test(line.value) ? { url: line.value } : null
}

/**
 * A new contact's vCard: their name, as Outlook and Apple show it split into given name and family name too, their address
 * and their organisation. Version 3.0, which every server takes, iCloud's among them.
 */
export function writeCard({ uid = randomUUID(), name = '', address, organization = '' }: { uid?: string; name?: string; address: string; organization?: string }) {
  const [, n] = nameLines(name)
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'PRODID:-//Dispatch//Dispatch//EN',
    `UID:${uid}`,
    `FN:${escapeText(name || address)}`,
    n,
    `EMAIL;TYPE=INTERNET:${address}`,
    ...(organization ? [`ORG:${escapeText(organization)}`] : []),
    'END:VCARD',
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

/**
 * A new group's vCard, as iCloud and Apple's Contacts make them (version 3.0 with X-ADDRESSBOOKSERVER-KIND), which other
 * apps read too; its members come later, by `withMember`.
 */
export function writeGroup({ uid = randomUUID(), name }: { uid?: string; name: string }) {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', 'PRODID:-//Dispatch//Dispatch//EN', `UID:${uid}`, `FN:${escapeText(name)}`, `N:${escapeText(name)};;;;`, 'X-ADDRESSBOOKSERVER-KIND:group', 'END:VCARD']
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** A property's name, without its group (`item1.`) or parameters, upper-cased. */
const local = (line: string) => line.split(':')[0].split(';')[0].replace(/^[^.]*\./, '').toUpperCase()

/**
 * vCard `text`'s lines, unfolded, without those `drop` names, with `add` put in before its END:VCARD.
 */
function withLines(text: string, drop: string[], add: string[]) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const kept = lines.filter((l) => !drop.includes(local(l)))
  kept.splice(kept.findLastIndex((l) => l.trim().toUpperCase() === 'END:VCARD'), 0, ...add)
  while (kept.at(-1) === '') kept.pop()
  return kept.map(fold).join('\r\n') + '\r\n'
}

/**
 * A name typed whole, split as Outlook and Apple show it: the first word the given name, the rest the family name. A guess
 * that fits few names outside the West, so a name that didn't change keeps the parts it has.
 */
export const nameParts = (name: string) => {
  const [given = '', ...rest] = name.split(/\s+/).filter(Boolean)
  return { given, family: rest.join(' ') }
}

/** A name as FN and N give it: whole, and split into family name and given name. */
const nameLines = (name: string) => {
  const { given, family } = nameParts(name)
  return [`FN:${escapeText(name)}`, `N:${escapeText(family)};${escapeText(given)};;;`]
}

/**
 * A contact's vCard `text` with its name, organisation, title and addresses as given, the first address preferred, and its
 * `details` (details.ts), where given. An address, a phone number, a postal address or a website it had keeps its line,
 * with its type and Apple's label; the rest of the card, its department and the parts of a name that stays the same too,
 * stays as it was.
 */
export function withContact(text: string, { name, organization = '', title = '', addresses, details }: { name: string; organization?: string; title?: string; addresses: string[]; details?: ContactDetails }) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const emails = lines.filter((l) => local(l) === 'EMAIL')
  const valueOf = (line: string) => line.slice(line.indexOf(':') + 1).replace(/^mailto:/i, '').trim().toLowerCase()
  const department = parts(lines.find((l) => local(l) === 'ORG')?.split(/:(.*)/s)[1] ?? '')[1] ?? ''
  const card = components(text).find((c) => c.name === 'VCARD')
  const renamed = !card || readCard(card).name !== name
  const four = lines.some((l) => /^VERSION:4/i.test(l.trim()))
  return withLines(text, [...(renamed ? ['FN', 'N'] : []), 'EMAIL', 'ORG', 'TITLE', ...(details ? DETAIL_LINES : [])], [
    ...(renamed ? nameLines(name) : []),
    ...addresses.map((a) => emails.find((l) => valueOf(l) === a) ?? `EMAIL;TYPE=INTERNET:${a}`),
    ...(organization || department ? [`ORG:${escapeText(organization)}${department ? `;${escapeText(department)}` : ''}`] : []),
    ...(title ? [`TITLE:${escapeText(title)}`] : []),
    ...(details ? detailLines(lines, details, four) : []),
  ])
}

const DETAIL_LINES = ['TEL', 'ADR', 'BDAY', 'URL', 'NOTE']
const TEL_TYPES = { mobile: 'CELL', home: 'HOME', work: 'WORK', other: 'VOICE' }

/**
 * The lines of `details`, each the card's own (of `lines`) where it had it as it is.
 */
function detailLines(lines: string[], { phones, places, birthday, websites, notes }: ContactDetails, four: boolean) {
  // A line of the card as it reads alone, to see whether it says the same.
  const read = (line: string) => linesOf(components(`BEGIN:VCARD\r\n${line}\r\nEND:VCARD`)[0])[0]
  const had = lines.filter((l) => DETAIL_LINES.includes(local(l)))
  const same = (name: string, wanted: unknown, of: (line: Line) => unknown) => had.find((l) => local(l) === name && JSON.stringify(of(read(l))) === JSON.stringify(wanted))
  const adr = (p: Place) => `;${[p.street.split('\n')[1] ?? '', p.street.split('\n')[0], p.city, p.region, p.postalCode, p.country].map(escapeText).join(';')}`
  const { year, month, day } = birthday ? birthdayParts(birthday) : { year: null, month: 0, day: 0 }
  const mm = String(month).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  // vCard 3 has no birthday without a year: Apple writes 1604, and says so.
  const bday = !birthday ? null : year ? `BDAY:${birthday}` : four ? `BDAY:--${mm}${dd}` : `BDAY;X-APPLE-OMIT-YEAR=1604:1604-${mm}-${dd}`
  return [
    ...phones.map((p) => same('TEL', p, phoneOf) ?? `TEL;TYPE=${TEL_TYPES[p.kind]}:${p.value}`),
    ...places.map((p) => same('ADR', p, placeOf) ?? `ADR;TYPE=${p.kind.toUpperCase()}:${adr(p)}`),
    ...(bday ? [had.find((l) => local(l) === 'BDAY' && cleanDetails({ birthday: read(l).value }).birthday === birthday) ?? bday] : []),
    ...websites.map((w) => same('URL', w, (l) => unescape(l.value)) ?? `URL:${w}`),
    ...(notes ? [`NOTE:${escapeText(notes)}`] : []),
  ]
}

/** A card's vCard `text` with `picture` for its PHOTO: a data: URI in vCard 4, base64 with its TYPE in vCard 3. */
export function withPhoto(text: string, { type, data }: Picture) {
  const four = /^VERSION:4/im.test(text)
  return withLines(text, ['PHOTO'], [four ? `PHOTO:data:${type};base64,${data}` : `PHOTO;ENCODING=b;TYPE=${type.replace(/^image\//, '').toUpperCase()}:${data}`])
}

/**
 * A group's vCard `text` named `name`.
 */
export const withName = (text: string, name: string) => withLines(text, ['FN', 'N'], [`FN:${escapeText(name)}`, `N:${escapeText(name)};;;;`])

/**
 * A group's vCard `text` with a member put in (`add`, `urn:uuid:<uid>` or `mailto:<address>`) or taken out (`remove`, any
 * of those values), each as the card already names its members: vCard 4's MEMBER or Apple's X-ADDRESSBOOKSERVER-MEMBER.
 * The rest of the card stays as it was.
 */
export function withMember(text: string, { add = null, remove = [] }: { add?: string | null; remove?: string[] }) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const isMember = (line: string) => local(line) === 'MEMBER' || local(line) === 'X-ADDRESSBOOKSERVER-MEMBER'
  const valueOf = (line: string) => line.slice(line.indexOf(':') + 1).trim().toLowerCase()
  const gone = remove.map((r) => r.toLowerCase())
  const kept = lines.filter((l) => !(isMember(l) && gone.includes(valueOf(l))))
  if (add && !kept.some((l) => isMember(l) && valueOf(l) === add.toLowerCase())) {
    const four = kept.some((l) => local(l) === 'KIND')
    kept.splice(kept.findLastIndex((l) => l.trim().toUpperCase() === 'END:VCARD'), 0, `${four ? 'MEMBER' : 'X-ADDRESSBOOKSERVER-MEMBER'}:${add}`)
  }
  while (kept.at(-1) === '') kept.pop()
  return kept.map(fold).join('\r\n') + '\r\n'
}
