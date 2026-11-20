import { randomUUID } from 'node:crypto'
import { components, contentText, escapeText, quotedPrintable, unescape, type Component, type Line } from '../text/contentlines.ts'
import { isAddress } from '../text/addresses.ts'
import type { AddressLabels } from './address-labels.ts'
import { birthdayParts, cleanDetails, PHONE_KINDS, PLACE_KINDS } from './details.ts'
import type { ContactDetails, Phone, Place } from './details.ts'

/*
 * vCard (RFC 2426 and 6350) as CardDAV address books store contacts: read to identify people, written for Save to
 * contacts. The line syntax is iCalendar's, so ical.ts parses it. Properties may carry a group prefix (`item1.EMAIL`),
 * as Apple writes them; the prefix is ignored, except to find an address's X-ABLabel, its label.
 */

/**
 * The contacts in vCard text. `addresses` are lowercased, preferred first; `photo` is { type, data } for an embedded
 * picture or { url } for a linked one. Cards without an address are dropped, since Dispatch knows people by address,
 * unless they have a birthday, which the Birthdays calendar shows.
 */
export function readCards(text: string) {
  return components(text)
    .filter((c) => c.name === 'VCARD' && !isGroup(linesOf(c)))
    .map(readCard)
    .filter((card) => card.addresses.length || (card.name && card.details.birthday))
}

export type Photo = PhotoData | { url: string }
/** A picture's bytes. */
export type PhotoData = { type: string; data: Buffer }
/** A contact's picture as queued writes store it: bytes in base64. */
export type Picture = { type: string; data: string }

// What a picture may be: never SVG or HTML, which could run in the window.
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const LARGEST = 5_000_000

/** The picture in an HTTP response, or null for a failed response, one that is no picture or one too large for one. */
export async function photoFrom(response: Response): Promise<PhotoData | null> {
  const type = (response.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim().toLowerCase()
  if (!response.ok || !IMAGE_TYPES.includes(type) || Number(response.headers.get('content-length')) > LARGEST) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    if (size > LARGEST) return null
    chunks.push(chunk)
  }
  return { type, data: Buffer.concat(chunks) }
}

/** The picture in an HTTP response in base64, or null for a failed response. */
export async function pictureFrom(response: Response): Promise<Picture | null> {
  const photo = await photoFrom(response)
  return photo && { type: photo.type, data: photo.data.toString('base64') }
}
/** `updated` is the card's REV as an ISO time. */
export type Card = { uid: string | null; name: string; addresses: string[]; labels: AddressLabels; organization: string | null; department: string | null; title: string | null; photo: Photo | null; details: ContactDetails; updated: string | null }

const isGroup = (lines: Line[]) => lines.some((l) => (l.name === 'KIND' || l.name === 'X-ADDRESSBOOKSERVER-KIND') && l.value.trim().toLowerCase() === 'group')

/** A card's lines with group prefixes removed and vCard 2.1 QUOTED-PRINTABLE values decoded. */
const linesOf = (card: Component): Line[] =>
  card.lines.map((l) => {
    const encoded = /^QUOTED-PRINTABLE$/i.test(l.params.ENCODING ?? '') || /\bQUOTED-PRINTABLE\b/i.test(l.params.TYPE ?? '')
    return { ...l, name: l.name.slice(l.name.lastIndexOf('.') + 1), ...(encoded && { value: quotedPrintable(l.value, l.params.CHARSET) }) }
  })

const emailOf = (line: Line) => line.value.replace(/^mailto:/i, '').trim().toLowerCase()
/** A property's group (`item1` of `item1.EMAIL`, named or written out as a line), or null. */
const lineGroup = (line: string) => /^([^.:;]+)\./.exec(line)?.[1]?.toLowerCase() ?? null
// Apple's own labels, such as `_$!<Work>!$_`, are kinds rather than labels the user typed.
const isOwnLabel = (label: string) => /^_\$!<.*>!\$_$/.test(label.trim())

/** A card's address labels: Apple's X-ABLabel in an address's group, other than Apple's own. */
function labelsOf(card: Component): AddressLabels {
  const named = (l: Line) => l.name.slice(l.name.indexOf('.') + 1).toUpperCase()
  const label = (group: string) => card.lines.find((l) => lineGroup(l.name) === group && named(l) === 'X-ABLABEL')
  return Object.fromEntries(
    card.lines.flatMap((l) => {
      const group = lineGroup(l.name)
      const found = group && named(l) === 'EMAIL' ? unescape(label(group)?.value ?? '').trim() : ''
      return found && !isOwnLabel(found) ? [[emailOf(l), found]] : []
    }),
  )
}

function readCard(card: Component): Card {
  const lines = linesOf(card)
  const all = (name: string) => lines.filter((l) => l.name === name)
  const value = (name: string) => unescape(all(name)[0]?.value ?? '').trim()
  // N is family;given;additional;prefixes;suffixes; used when FN is missing.
  const [family = '', given = ''] = parts(all('N')[0]?.value ?? '')
  const preferred = (l: Line) => /\bpref\b/i.test(l.params.TYPE ?? '') || l.params.PREF === '1'
  const emails = all('EMAIL').toSorted((a, b) => Number(preferred(b)) - Number(preferred(a)))
  const addresses = [...new Set(emails.map(emailOf).filter(isAddress))]
  const [organization = '', department = ''] = parts(all('ORG')[0]?.value ?? '')
  return {
    uid: value('UID') || null,
    // A company's card may have only an organisation as its name.
    name: value('FN') || [given, family].filter(Boolean).join(' ') || organization,
    addresses,
    labels: labelsOf(card),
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

/** A REV (basic form 20261101T120000Z or extended) as an ISO time; null when it isn't a time. */
function revOf(rev: string): string | null {
  const match = rev.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):?(\d{2}):?(\d{2})?)?/)
  if (!match) return null
  const [, year, month, day, hour = '00', minute = '00', second = '00'] = match
  const time = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${/Z$/i.test(rev) || !match[4] ? 'Z' : ''}`)
  return Number.isNaN(time.getTime()) ? null : time.toISOString()
}

/** The kind (one of `kinds`) a TEL or ADR line's TYPE names; `other` when none matches. */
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
 * The groups in vCard text: vCard 4's KIND:group with MEMBER, or iCloud's X-ADDRESSBOOKSERVER-KIND:group with
 * X-ADDRESSBOOKSERVER-MEMBER. A member is another card's UID (`urn:uuid:…`) or an address (`mailto:…`), returned as
 * { uid } or { address }.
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

/** A PHOTO as vCard 3 (base64 with TYPE) or vCard 4 (data: URI or URL). */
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

/** A new contact's vCard 3.0 (accepted by every server, iCloud included) with FN, N, address and organisation. */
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
  return contentText(lines)
}

/** A new empty group's vCard 3.0 with X-ADDRESSBOOKSERVER-KIND, the form iCloud and Apple Contacts use; members are added by `withMember`. */
export function writeGroup({ uid = randomUUID(), name }: { uid?: string; name: string }) {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', 'PRODID:-//Dispatch//Dispatch//EN', `UID:${uid}`, `FN:${escapeText(name)}`, `N:${escapeText(name)};;;;`, 'X-ADDRESSBOOKSERVER-KIND:group', 'END:VCARD']
  return contentText(lines)
}

/** A property's upper-cased name without group prefix (`item1.`) or parameters. */
const local = (line: string) => line.split(':')[0].split(';')[0].replace(/^[^.]*\./, '').toUpperCase()

/** The lines of vCard `text`, unfolded. */
const unfolded = (text: string) => text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)

/** A card's unfolded `lines` as vCard text, without those `dropped`, with `add` inserted before END:VCARD. */
function rewritten(lines: string[], dropped: (line: string) => boolean, add: string[]) {
  const kept = lines.filter((l) => !dropped(l))
  kept.splice(kept.findLastIndex((l) => l.trim().toUpperCase() === 'END:VCARD'), 0, ...add)
  while (kept.at(-1) === '') kept.pop()
  return contentText(kept)
}

/** vCard `text` without the properties named in `drop`, with `add` inserted before END:VCARD. */
const withLines = (text: string, drop: string[], add: string[]) => rewritten(unfolded(text), (l) => drop.includes(local(l)), add)

/** Splits a full name as Outlook and Apple show it: first word given name, the rest family name. A Western-name guess, so an unchanged name keeps its existing parts. */
export const nameParts = (name: string) => {
  const [given = '', ...rest] = name.split(/\s+/).filter(Boolean)
  return { given, family: rest.join(' ') }
}

/** The FN and N lines for a name. */
const nameLines = (name: string) => {
  const { given, family } = nameParts(name)
  return [`FN:${escapeText(name)}`, `N:${escapeText(family)};${escapeText(given)};;;`]
}

/**
 * A contact's vCard `text` rewritten with the given name, organisation, title, addresses (first preferred) with their
 * `labels`, and `details` (details.ts) when given. Addresses, phones, postal addresses and websites the card already had
 * keep their original line, with type and Apple's own label. Everything else stays: the rest of the card, the
 * department, and the name parts when the name is unchanged.
 */
export function withContact(text: string, { name, organization = '', title = '', addresses, labels = {}, details }: { name: string; organization?: string; title?: string; addresses: string[]; labels?: AddressLabels; details?: ContactDetails }) {
  const lines = unfolded(text)
  const emails = lines.filter((l) => local(l) === 'EMAIL')
  const valueOf = (line: string) => line.slice(line.indexOf(':') + 1).replace(/^mailto:/i, '').trim().toLowerCase()
  const department = parts(lines.find((l) => local(l) === 'ORG')?.split(/:(.*)/s)[1] ?? '')[1] ?? ''
  const card = components(text).find((c) => c.name === 'VCARD')
  const renamed = !card || readCard(card).name !== name
  const four = lines.some((l) => /^VERSION:4/i.test(l.trim()))
  const emailLabels = lines.filter((l) => local(l) === 'X-ABLABEL' && emails.some((e) => lineGroup(e) && lineGroup(e) === lineGroup(l)))
  const replaced = [...(renamed ? ['FN', 'N'] : []), 'EMAIL', 'ORG', 'TITLE', ...(details ? DETAIL_LINES : [])]
  return rewritten(lines, (l) => emailLabels.includes(l) || replaced.includes(local(l)), [
    ...(renamed ? nameLines(name) : []),
    ...labelledEmails(lines, addresses.map((a) => ({ line: emails.find((l) => valueOf(l) === a) ?? `EMAIL;TYPE=INTERNET:${a}`, label: labels[a] })), emailLabels),
    ...(organization || department ? [`ORG:${escapeText(organization)}${department ? `;${escapeText(department)}` : ''}`] : []),
    ...(title ? [`TITLE:${escapeText(title)}`] : []),
    ...(details ? detailLines(lines, details, four) : []),
  ])
}

/**
 * The EMAIL lines, each with an X-ABLabel in its group when it has a `label`, or else the Apple label it had among
 * `hadLabels`. A labelled line without a group gets a new `itemN` the card's `lines` don't use.
 */
function labelledEmails(lines: string[], emails: { line: string; label?: string }[], hadLabels: string[]) {
  const used = new Set(lines.map(lineGroup))
  let n = 0
  const fresh = () => {
    while (used.has(`item${++n}`));
    return `item${n}`
  }
  return emails.flatMap(({ line, label }) => {
    const group = lineGroup(line)
    if (!label) return [line, ...hadLabels.filter((l) => group && lineGroup(l) === group && isOwnLabel(l.slice(l.indexOf(':') + 1)))]
    const named = group ? line.slice(line.indexOf('.') + 1) : line
    const into = group ?? fresh()
    return [`${into}.${named}`, `${into}.X-ABLabel:${escapeText(label)}`]
  })
}

const DETAIL_LINES = ['TEL', 'ADR', 'BDAY', 'URL', 'NOTE']
const TEL_TYPES = { mobile: 'CELL', home: 'HOME', work: 'WORK', other: 'VOICE' }

/** The property lines for `details`, reusing the card's own line (from `lines`) where it already says the same. */
function detailLines(lines: string[], { phones, places, birthday, websites, notes }: ContactDetails, four: boolean) {
  // Parses a single line on its own, to compare its meaning with the wanted value.
  const read = (line: string) => linesOf(components(`BEGIN:VCARD\r\n${line}\r\nEND:VCARD`)[0])[0]
  const had = lines.filter((l) => DETAIL_LINES.includes(local(l)))
  const same = (name: string, wanted: unknown, parse: (line: Line) => unknown) => had.find((l) => local(l) === name && JSON.stringify(parse(read(l))) === JSON.stringify(wanted))
  const adr = (p: Place) => `;${[p.street.split('\n')[1] ?? '', p.street.split('\n')[0], p.city, p.region, p.postalCode, p.country].map(escapeText).join(';')}`
  const { year, month, day } = birthday ? birthdayParts(birthday) : { year: null, month: 0, day: 0 }
  const mm = String(month).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  // vCard 3 can't express a birthday without a year; Apple writes 1604 with X-APPLE-OMIT-YEAR.
  const bday = !birthday ? null : year ? `BDAY:${birthday}` : four ? `BDAY:--${mm}${dd}` : `BDAY;X-APPLE-OMIT-YEAR=1604:1604-${mm}-${dd}`
  return [
    ...phones.map((p) => same('TEL', p, phoneOf) ?? `TEL;TYPE=${TEL_TYPES[p.kind]}:${p.value}`),
    ...places.map((p) => same('ADR', p, placeOf) ?? `ADR;TYPE=${p.kind.toUpperCase()}:${adr(p)}`),
    ...(bday ? [had.find((l) => local(l) === 'BDAY' && cleanDetails({ birthday: read(l).value }).birthday === birthday) ?? bday] : []),
    ...websites.map((w) => same('URL', w, (l) => unescape(l.value)) ?? `URL:${w}`),
    ...(notes ? [`NOTE:${escapeText(notes)}`] : []),
  ]
}

/** The card `text` with `picture` as its PHOTO: a data: URI in vCard 4, base64 with TYPE in vCard 3. */
export function withPhoto(text: string, { type, data }: Picture) {
  const four = /^VERSION:4/im.test(text)
  return withLines(text, ['PHOTO'], [four ? `PHOTO:data:${type};base64,${data}` : `PHOTO;ENCODING=b;TYPE=${type.replace(/^image\//, '').toUpperCase()}:${data}`])
}

/** A group's vCard `text` renamed to `name`. */
export const withName = (text: string, name: string) => withLines(text, ['FN', 'N'], [`FN:${escapeText(name)}`, `N:${escapeText(name)};;;;`])

/**
 * A group's vCard `text` with a member added (`urn:uuid:<uid>` or `mailto:<address>`) and members removed (any such
 * values), using the card's own member property: vCard 4's MEMBER or Apple's X-ADDRESSBOOKSERVER-MEMBER.
 */
export function withMember(text: string, { add = null, remove = [] }: { add?: string | null; remove?: string[] }) {
  const lines = unfolded(text)
  const isMember = (line: string) => local(line) === 'MEMBER' || local(line) === 'X-ADDRESSBOOKSERVER-MEMBER'
  const valueOf = (line: string) => line.slice(line.indexOf(':') + 1).trim().toLowerCase()
  const gone = remove.map((r) => r.toLowerCase())
  const removed = (line: string) => isMember(line) && gone.includes(valueOf(line))
  const there = lines.some((l) => !removed(l) && isMember(l) && valueOf(l) === add?.toLowerCase())
  const four = lines.some((l) => local(l) === 'KIND')
  return rewritten(lines, removed, add && !there ? [`${four ? 'MEMBER' : 'X-ADDRESSBOOKSERVER-MEMBER'}:${add}`] : [])
}
