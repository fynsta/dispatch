import { randomUUID } from 'node:crypto'
import { components, contentText, escapeText, PRODID, quotedPrintable, unescape, unfoldedLines, type Component, type Line } from '../text/contentlines.ts'
import { givenAndFamily, isAddress, mailtoAddress } from '../text/addresses.ts'
import type { AddressLabels } from '../api/people.ts'
import { birthdayParts, cleanDetails, in1604, PHONE_KINDS, PLACE_KINDS } from './details.ts'
import type { ContactDetails, Phone, Place } from '../api/people.ts'
import type { Photo, Picture } from './photos.ts'

export const cardsIn = (text: string) => components(text).filter((c) => c.name === 'VCARD' && !isGroup(linesOf(c))).map(readCard)

export const readCards = (text: string) => cardsIn(text).filter((card) => card.addresses.length || (card.name && card.details.birthday))

export type Card = { uid: string | null; name: string; addresses: string[]; labels: AddressLabels; organization: string | null; department: string | null; title: string | null; photo: Photo | null; details: ContactDetails; updated: string | null }

const isGroup = (lines: Line[]) => lines.some((l) => (l.name === 'KIND' || l.name === 'X-ADDRESSBOOKSERVER-KIND') && l.value.trim().toLowerCase() === 'group')

const linesOf = (card: Component): Line[] =>
  card.lines.map((l) => {
    const encoded = /^QUOTED-PRINTABLE$/i.test(l.params.ENCODING ?? '') || /\bQUOTED-PRINTABLE\b/i.test(l.params.TYPE ?? '')
    return { ...l, name: l.name.slice(l.name.lastIndexOf('.') + 1), ...(encoded && { value: quotedPrintable(l.value, l.params.CHARSET) }) }
  })

const emailOf = (line: Line) => mailtoAddress(line.value)
const lineGroup = (line: string) => /^([^.:;]+)\./.exec(line)?.[1]?.toLowerCase() ?? null
// Apple's built-in labels, such as `_$!<Work>!$_`, are kinds rather than labels the user typed.
const isAppleStockLabel = (label: string) => /^_\$!<.*>!\$_$/.test(label.trim())

function labelsOf(card: Component): AddressLabels {
  const named = (l: Line) => l.name.slice(l.name.indexOf('.') + 1).toUpperCase()
  const label = (group: string) => card.lines.find((l) => lineGroup(l.name) === group && named(l) === 'X-ABLABEL')
  return Object.fromEntries(
    card.lines.flatMap((l) => {
      const group = lineGroup(l.name)
      const found = group && named(l) === 'EMAIL' ? unescape(label(group)?.value ?? '').trim() : ''
      return found && !isAppleStockLabel(found) ? [[emailOf(l), found]] : []
    }),
  )
}

function readCard(card: Component): Card {
  const lines = linesOf(card)
  const all = (name: string) => lines.filter((l) => l.name === name)
  const value = (name: string) => unescape(all(name)[0]?.value ?? '').trim()
  const [family = '', given = ''] = parts(all('N')[0]?.value ?? '')
  const preferred = (l: Line) => /\bpref\b/i.test(l.params.TYPE ?? '') || l.params.PREF === '1'
  const emails = all('EMAIL').toSorted((a, b) => Number(preferred(b)) - Number(preferred(a)))
  const addresses = [...new Set(emails.map(emailOf).filter(isAddress))]
  const [organization = '', department = ''] = parts(all('ORG')[0]?.value ?? '')
  return {
    uid: value('UID') || null,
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

function revOf(rev: string): string | null {
  const match = rev.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):?(\d{2}):?(\d{2})?)?/)
  if (!match) return null
  const [, year, month, day, hour = '00', minute = '00', second = '00'] = match
  const time = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${/Z$/i.test(rev) || !match[4] ? 'Z' : ''}`)
  return Number.isNaN(time.getTime()) ? null : time.toISOString()
}

const kindOf = <K extends string>(line: Line, kinds: K[]): K => {
  const types = String(line.params.TYPE ?? '').toLowerCase().split(/[,\s]+/)
  if ((kinds as string[]).includes('mobile') && types.some((t) => t === 'cell' || t === 'iphone' || t === 'mobile')) return 'mobile' as K
  return kinds.find((k) => types.includes(k)) ?? ('other' as K)
}
const phoneOf = (line: Line): Phone => ({ kind: kindOf(line, PHONE_KINDS), value: line.value.replace(/^tel:/i, '') })
const placeOf = (line: Line): Place => {
  const [, extended = '', street = '', city = '', region = '', postalCode = '', country = ''] = parts(line.value)
  return { kind: kindOf(line, PLACE_KINDS), street: [street, extended].filter(Boolean).join('\n'), city, region, postalCode, country }
}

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
        .map((v) => (/^mailto:/i.test(v) ? { address: mailtoAddress(v) } : { uid: v.replace(/^urn:uuid:/i, '') }))
      return { uid: value('UID') || null, name: value('FN') || value('N').replace(/;+$/, ''), members }
    })
    .filter((g) => g.name)
}

const parts = (value: string) => value.split(/(?<!\\);/).map((p) => unescape(p).trim())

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

export function writeCard({ uid = randomUUID(), name = '', address, organization = '' }: { uid?: string; name?: string; address: string; organization?: string }) {
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    PRODID,
    `UID:${uid}`,
    ...nameLines(name, address),
    `EMAIL;TYPE=INTERNET:${address}`,
    ...(organization ? [`ORG:${escapeText(organization)}`] : []),
    'END:VCARD',
  ]
  return contentText(lines)
}

export function writeGroup({ uid = randomUUID(), name }: { uid?: string; name: string }) {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', PRODID, `UID:${uid}`, `FN:${escapeText(name)}`, `N:${escapeText(name)};;;;`, 'X-ADDRESSBOOKSERVER-KIND:group', 'END:VCARD']
  return contentText(lines)
}

const local = (line: string) => line.split(':')[0].split(';')[0].replace(/^[^.]*\./, '').toUpperCase()

function rewritten(lines: string[], dropped: (line: string) => boolean, add: string[]) {
  const kept = lines.filter((l) => !dropped(l))
  kept.splice(kept.findLastIndex((l) => l.trim().toUpperCase() === 'END:VCARD'), 0, ...add)
  while (kept.at(-1) === '') kept.pop()
  return contentText(kept)
}

const withLines = (text: string, drop: string[], add: string[]) => rewritten(unfoldedLines(text),(l) => drop.includes(local(l)), add)

const nameLines = (name: string, address: string) => {
  const { given, family } = givenAndFamily(name)
  return [`FN:${escapeText(name || address)}`, `N:${escapeText(family)};${escapeText(given)};;;`]
}

export function withContact(text: string, { name, organization = '', title = '', addresses, labels = {}, details }: { name: string; organization?: string; title?: string; addresses: string[]; labels?: AddressLabels; details?: ContactDetails }) {
  const lines = unfoldedLines(text)
  const emails = lines.filter((l) => local(l) === 'EMAIL')
  const valueOf = (line: string) => mailtoAddress(line.slice(line.indexOf(':') + 1))
  const department = parts(lines.find((l) => local(l) === 'ORG')?.split(/:(.*)/s)[1] ?? '')[1] ?? ''
  const card = components(text).find((c) => c.name === 'VCARD')
  const renamed = !card || readCard(card).name !== (name || addresses[0])
  const four = lines.some((l) => /^VERSION:4/i.test(l.trim()))
  const emailLabels = lines.filter((l) => local(l) === 'X-ABLABEL' && emails.some((e) => lineGroup(e) && lineGroup(e) === lineGroup(l)))
  const replaced = [...(renamed ? ['FN', 'N'] : []), 'EMAIL', 'ORG', 'TITLE', ...(details ? DETAIL_LINES : [])]
  return rewritten(lines, (l) => emailLabels.includes(l) || replaced.includes(local(l)), [
    ...(renamed ? nameLines(name, addresses[0]) : []),
    ...labelledEmails(lines, addresses.map((a) => ({ line: emails.find((l) => valueOf(l) === a) ?? `EMAIL;TYPE=INTERNET:${a}`, label: labels[a] })), emailLabels),
    ...(organization || department ? [`ORG:${escapeText(organization)}${department ? `;${escapeText(department)}` : ''}`] : []),
    ...(title ? [`TITLE:${escapeText(title)}`] : []),
    ...(details ? detailLines(lines, details, four) : []),
  ])
}

function labelledEmails(lines: string[], emails: { line: string; label?: string }[], hadLabels: string[]) {
  const used = new Set(lines.map(lineGroup))
  let n = 0
  const fresh = () => {
    while (used.has(`item${++n}`));
    return `item${n}`
  }
  return emails.flatMap(({ line, label }) => {
    const group = lineGroup(line)
    if (!label) return [line, ...hadLabels.filter((l) => group && lineGroup(l) === group && isAppleStockLabel(l.slice(l.indexOf(':') + 1)))]
    const named = group ? line.slice(line.indexOf('.') + 1) : line
    const into = group ?? fresh()
    return [`${into}.${named}`, `${into}.X-ABLabel:${escapeText(label)}`]
  })
}

const DETAIL_LINES = ['TEL', 'ADR', 'BDAY', 'URL', 'NOTE']
const TEL_TYPES = { mobile: 'CELL', home: 'HOME', work: 'WORK', other: 'VOICE' }

function detailLines(lines: string[], { phones, places, birthday, websites, notes }: ContactDetails, four: boolean) {
  const read = (line: string) => linesOf(components(`BEGIN:VCARD\r\n${line}\r\nEND:VCARD`)[0])[0]
  const had = lines.filter((l) => DETAIL_LINES.includes(local(l)))
  const same = (name: string, wanted: unknown, parse: (line: Line) => unknown) => had.find((l) => local(l) === name && JSON.stringify(parse(read(l))) === JSON.stringify(wanted))
  const adr = (p: Place) => `;${[p.street.split('\n')[1] ?? '', p.street.split('\n')[0], p.city, p.region, p.postalCode, p.country].map(escapeText).join(';')}`
  // vCard 3 can't express a birthday without a year; Apple writes 1604 with X-APPLE-OMIT-YEAR.
  const bday = !birthday ? null : birthdayParts(birthday).year ? `BDAY:${birthday}` : four ? `BDAY:${birthday.replace(/-(\d\d)$/, '$1')}` : `BDAY;X-APPLE-OMIT-YEAR=1604:${in1604(birthday)}`
  return [
    ...phones.map((p) => same('TEL', p, phoneOf) ?? `TEL;TYPE=${TEL_TYPES[p.kind]}:${p.value}`),
    ...places.map((p) => same('ADR', p, placeOf) ?? `ADR;TYPE=${p.kind.toUpperCase()}:${adr(p)}`),
    ...(bday ? [had.find((l) => local(l) === 'BDAY' && cleanDetails({ birthday: read(l).value }).birthday === birthday) ?? bday] : []),
    ...websites.map((w) => same('URL', w, (l) => unescape(l.value)) ?? `URL:${w}`),
    ...(notes ? [`NOTE:${escapeText(notes)}`] : []),
  ]
}

export function withPhoto(text: string, { type, data }: Picture) {
  const four = /^VERSION:4/im.test(text)
  return withLines(text, ['PHOTO'], [four ? `PHOTO:data:${type};base64,${data}` : `PHOTO;ENCODING=b;TYPE=${type.replace(/^image\//, '').toUpperCase()}:${data}`])
}

export const withName = (text: string, name: string) => withLines(text, ['FN', 'N'], [`FN:${escapeText(name)}`, `N:${escapeText(name)};;;;`])

export function withMember(text: string, { add = null, remove = [] }: { add?: string | null; remove?: string[] }) {
  const lines = unfoldedLines(text)
  const isMember = (line: string) => local(line) === 'MEMBER' || local(line) === 'X-ADDRESSBOOKSERVER-MEMBER'
  const valueOf = (line: string) => line.slice(line.indexOf(':') + 1).trim().toLowerCase()
  const gone = remove.map((r) => r.toLowerCase())
  const removed = (line: string) => isMember(line) && gone.includes(valueOf(line))
  const there = lines.some((l) => !removed(l) && isMember(l) && valueOf(l) === add?.toLowerCase())
  const four = lines.some((l) => local(l) === 'KIND')
  return rewritten(lines, removed, add && !there ? [`${four ? 'MEMBER' : 'X-ADDRESSBOOKSERVER-MEMBER'}:${add}`] : [])
}
