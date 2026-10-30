import { randomUUID } from 'node:crypto'
import { components, escapeText, fold, quotedPrintable, unescape } from '../calendar/ical.js'
import { isAddress } from '../mail/addresses.js'

/*
 * vCard (RFC 2426 and 6350), as CardDAV address books keep contacts: read for who someone is, and written for Save to
 * contacts. Its lines are iCalendar's, so ical.js reads them; a property may come in a group (`item1.EMAIL`), as Apple
 * writes them, which is left off.
 */

/**
 * The contacts in vCard text, each as { uid, name, addresses, organization, department, title, photo }: `addresses` lowercased,
 * the preferred first; `photo` { type, data } when the card carries it, { url } when it points to it. Cards without an
 * address are left out: Dispatch knows people by their address.
 */
export function readCards(text) {
  return components(text)
    .filter((c) => c.name === 'VCARD')
    .map(readCard)
    .filter((card) => card.addresses.length)
}

/** A card's lines without their groups, and with vCard 2.1's QUOTED-PRINTABLE values read. */
const linesOf = (card) =>
  card.lines.map((l) => {
    const encoded = /^QUOTED-PRINTABLE$/i.test(l.params.ENCODING ?? '') || /\bQUOTED-PRINTABLE\b/i.test(l.params.TYPE ?? '')
    return { ...l, name: l.name.slice(l.name.lastIndexOf('.') + 1), ...(encoded && { value: quotedPrintable(l.value, l.params.CHARSET) }) }
  })

function readCard(card) {
  const lines = linesOf(card)
  const all = (name) => lines.filter((l) => l.name === name)
  const value = (name) => unescape(all(name)[0]?.value ?? '').trim()
  // N is family;given;additional;prefixes;suffixes, for a card without FN.
  const [family = '', given = ''] = parts(all('N')[0]?.value ?? '')
  const preferred = (l) => /\bpref\b/i.test(l.params.TYPE ?? '') || l.params.PREF === '1'
  const emails = all('EMAIL').toSorted((a, b) => preferred(b) - preferred(a))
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
    photo: photoOf(all('PHOTO')[0]),
  }
}

/**
 * The groups in vCard text, each as { uid, name, members }: vCard 4's KIND:group with MEMBER, or Apple's
 * X-ADDRESSBOOKSERVER-KIND:group with X-ADDRESSBOOKSERVER-MEMBER, as iCloud keeps them. A member is the UID of another
 * card (`urn:uuid:…`) or an address (`mailto:…`): `members` keeps each as { uid } or { address }.
 */
export function readGroups(text) {
  return components(text)
    .filter((c) => c.name === 'VCARD')
    .map(linesOf)
    .filter((lines) => lines.some((l) => (l.name === 'KIND' || l.name === 'X-ADDRESSBOOKSERVER-KIND') && l.value.trim().toLowerCase() === 'group'))
    .map((lines) => {
      const value = (name) => unescape(lines.find((l) => l.name === name)?.value ?? '').trim()
      const members = lines
        .filter((l) => l.name === 'MEMBER' || l.name === 'X-ADDRESSBOOKSERVER-MEMBER')
        .map((l) => l.value.trim())
        .map((v) => (/^mailto:/i.test(v) ? { address: v.slice(7).toLowerCase() } : { uid: v.replace(/^urn:uuid:/i, '') }))
      return { uid: value('UID') || null, name: value('FN') || value('N').replace(/;+$/, ''), members }
    })
    .filter((g) => g.name)
}

/** A structured value's parts, split at unescaped semicolons. */
const parts = (value) => value.split(/(?<!\\);/).map((p) => unescape(p).trim())

/** A picture as vCard 3 gives it, base64 with its TYPE, or as vCard 4 does, a data: URI or another address. */
function photoOf(line) {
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
export function writeCard({ uid = randomUUID(), name = '', address, organization = '' }) {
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
export function writeGroup({ uid = randomUUID(), name }) {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', 'PRODID:-//Dispatch//Dispatch//EN', `UID:${uid}`, `FN:${escapeText(name)}`, `N:${escapeText(name)};;;;`, 'X-ADDRESSBOOKSERVER-KIND:group', 'END:VCARD']
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** A property's name, without its group (`item1.`) or parameters, upper-cased. */
const local = (line) => line.split(':')[0].split(';')[0].replace(/^[^.]*\./, '').toUpperCase()

/** vCard `text`'s lines, unfolded, without those `drop` names, with `add` put in before its END:VCARD. */
function withLines(text, drop, add) {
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
export const nameParts = (name) => {
  const [given = '', ...rest] = name.split(/\s+/).filter(Boolean)
  return { given, family: rest.join(' ') }
}

/** A name as FN and N give it: whole, and split into family name and given name. */
const nameLines = (name) => {
  const { given, family } = nameParts(name)
  return [`FN:${escapeText(name)}`, `N:${escapeText(family)};${escapeText(given)};;;`]
}

/**
 * A contact's vCard `text` with its name, organisation, title and addresses as given, the first address preferred. An
 * address it had keeps its line, with its type; the rest of the card, its department and the parts of a name that stays
 * the same too, stays as it was.
 */
export function withContact(text, { name, organization = '', title = '', addresses }) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const emails = lines.filter((l) => local(l) === 'EMAIL')
  const valueOf = (line) => line.slice(line.indexOf(':') + 1).replace(/^mailto:/i, '').trim().toLowerCase()
  const department = parts(lines.find((l) => local(l) === 'ORG')?.split(/:(.*)/s)[1] ?? '')[1] ?? ''
  const card = components(text).find((c) => c.name === 'VCARD')
  const renamed = !card || readCard(card).name !== name
  return withLines(text, [...(renamed ? ['FN', 'N'] : []), 'EMAIL', 'ORG', 'TITLE'], [
    ...(renamed ? nameLines(name) : []),
    ...addresses.map((a) => emails.find((l) => valueOf(l) === a) ?? `EMAIL;TYPE=INTERNET:${a}`),
    ...(organization || department ? [`ORG:${escapeText(organization)}${department ? `;${escapeText(department)}` : ''}`] : []),
    ...(title ? [`TITLE:${escapeText(title)}`] : []),
  ])
}

/** A group's vCard `text` named `name`. */
export const withName = (text, name) => withLines(text, ['FN', 'N'], [`FN:${escapeText(name)}`, `N:${escapeText(name)};;;;`])

/**
 * A group's vCard `text` with a member put in (`add`, `urn:uuid:<uid>` or `mailto:<address>`) or taken out (`remove`, any
 * of those values), each as the card already names its members: vCard 4's MEMBER or Apple's X-ADDRESSBOOKSERVER-MEMBER.
 * The rest of the card stays as it was.
 */
export function withMember(text, { add = null, remove = [] }) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const isMember = (line) => local(line) === 'MEMBER' || local(line) === 'X-ADDRESSBOOKSERVER-MEMBER'
  const valueOf = (line) => line.slice(line.indexOf(':') + 1).trim().toLowerCase()
  const gone = remove.map((r) => r.toLowerCase())
  const kept = lines.filter((l) => !(isMember(l) && gone.includes(valueOf(l))))
  if (add && !kept.some((l) => isMember(l) && valueOf(l) === add.toLowerCase())) {
    const four = kept.some((l) => local(l) === 'KIND')
    kept.splice(kept.findLastIndex((l) => l.trim().toUpperCase() === 'END:VCARD'), 0, `${four ? 'MEMBER' : 'X-ADDRESSBOOKSERVER-MEMBER'}:${add}`)
  }
  while (kept.at(-1) === '') kept.pop()
  return kept.map(fold).join('\r\n') + '\r\n'
}
