import { fold, spelledOut } from './fold.ts'

const PART = String.raw`[^\s@<>",;]+`
const LABEL = String.raw`[^\s@<>",;.]+`
const ADDRESS = new RegExp(`^${PART}@${LABEL}(?:\\.${LABEL})*$`)

export const isAddress = (text: unknown): text is string => typeof text === 'string' && text.length <= 254 && ADDRESS.test(text)

export const displayName = (p: { name?: string | null; address?: string | null }): string => p.name || p.address || ''

export const addressKey = (value: unknown): string => String(value ?? '').trim().toLowerCase()

export const ownAddressesOf = (accounts: { email: string }[], identities: Record<string, { email: string }[]>) => [
  ...new Set([...accounts.map((a) => a.email), ...Object.values(identities).flat().map((i) => i.email)].map(addressKey)),
]

export function ownBy(addresses: Iterable<string | null | undefined>): (p: { address?: string | null }) => boolean {
  const mine = new Set([...addresses].map(addressKey).filter(Boolean))
  return (p) => mine.has(addressKey(p.address))
}

export const answeringAs = <I extends { email: string }>(people: { address?: string | null }[], own: I[]): I | undefined =>
  people.map((p) => own.find((identity) => addressKey(identity.email) === addressKey(p.address))).find(Boolean)

type Entry = { name?: string; address?: string; group?: Entry[] }

export const peopleIn = (field: { value?: Entry[] } | { value?: Entry[] }[] | undefined): Entry[] =>
  [field ?? []].flat().flatMap((header) => header.value ?? []).flatMap((entry) => entry.group ?? [entry])

export const formatPerson = (p: { name?: string; address?: string }): string =>
  p.name ? `${/[,;:@<>"()[\]\\]/.test(p.name) ? `"${p.name.replace(/(["\\])/g, '\\$1')}"` : p.name} <${p.address}>` : (p.address ?? '')

export const mailtoAddress = (value: string) => addressKey(value.trim().replace(/^mailto:/i, ''))

export const addressIn = (entry: string): string => addressKey(entry.match(/<([^>]*)>\s*$/)?.[1] ?? entry)

function afterAddress(entry: string): string[] {
  let quoted = false
  for (let i = 0; i < entry.length; i++) {
    if (entry[i] === '\\' && quoted) i++
    else if (entry[i] === '"') quoted = !quoted
    else if (entry[i] === '>' && !quoted && /^\s+[^\s(]/.test(entry.slice(i + 1))) return [entry.slice(0, i + 1), ...afterAddress(entry.slice(i + 1).trim())]
  }
  return [entry]
}

const ENTRY = /(?:"(?:[^"\\]|\\.)*(?:"|$)|<[^>]*(?:>|$)|[^,;\n])+/g

export const entriesIn = (line: string): string[] => (line.match(ENTRY)?.map((p) => p.trim()).filter(Boolean) ?? []).flatMap(afterAddress)

export function entriesEnd(line: string): number {
  let end = 0
  let at = 0
  for (const entry of line.matchAll(ENTRY)) {
    if (entry.index > at) end = entry.index
    at = entry.index + entry[0].length
  }
  return line.length > at ? line.length : end
}

const BRACKETED = /[<[](?:mailto:)?([^\s<>[\]]+@[^\s<>[\]]+)[>\]]/i
const BARE = /[^\s<>"',;:[\]]+@[^\s<>"',;[\]]+/
const BRACKETS = /[<[][^<>[\]]*[>\]]/g
const QUOTED_STRING = /"(?:[^"\\]|\\.)*"/g

export function personIn(entry: string): { name: string; address: string } {
  const text = entry.trim()
  const address = addressKey(text.match(BRACKETED)?.[1] ?? text.match(/<([^<>]*)>$/)?.[1] ?? text.match(BARE)?.[0])
  const name = text.replace(BRACKETS, '').replace(QUOTED_STRING, (quoted) => quoted.replace(/\\(.)/g, '$1'))
  return address ? { name: nameOf(name, address), address } : { name: '', address: text }
}

export function typedRecipients(text: string) {
  const found: string[] = []
  for (const part of entriesIn(text)) {
    const last = found.at(-1)
    if (last && !/[@<]/.test(last) && /^[^"<]+</.test(part)) found[found.length - 1] = formatPerson(personIn(`${last}, ${part}`))
    else found.push(part)
  }
  return found
}

export const isRecipient = (entry: string): boolean => isAddress(addressIn(entry))

export const addressesIn = (line: string | null | undefined): string[] => entriesIn(line ?? '').map(addressIn)

export const peopleOnLine = (line: string | null | undefined): { name: string; address: string }[] =>
  entriesIn(line ?? '')
    .filter(isRecipient)
    .map((entry) => ({ name: personIn(entry).name.trim(), address: addressIn(entry) }))

export const lineWithout = (line: string | null | undefined, leave: Iterable<string>): string => {
  const left = new Set(leave)
  return entriesIn(line ?? '').filter((entry) => !left.has(addressIn(entry))).join(', ')
}

export const addressedTo = (d: { to?: string | null; cc?: string | null; bcc?: string | null }): string[] =>
  [d.to, d.cc, d.bcc].flatMap((line) => entriesIn(line ?? '')).filter(isRecipient).map(addressIn)

const TITLE = /^(?:dr|doktor|prof|professor|professorin|mag|dipl|ing|med|herr|herrn|frau|mr|mrs|ms|mx|miss|mister|sir)\.?$|^(?:dr|prof)\.[\p{L}.]*$/iu

export const isTitle = (word: string): boolean => TITLE.test(word)

const SUFFIX = /^(?:inc|ltd|llc|plc|corp|co|gmbh|ag|kg|se|sa|bv|nv|ug|e\.?\s?v|jr|sr|i{2,3}|iv|phd|md|esq)\.?$/i
const isFirstName = (word: string) => !SUFFIX.test(word) && !isTitle(word)
const WORD = String.raw`\p{L}[\p{L}\p{M}'’.\- ]*`
const LAST_FIRST = new RegExp(`^(${WORD}),\\s*(${WORD})$`, 'u')
const ADDED = /^(.*?)(\s+(?:\(.*\)|\[.*\]|(?:via|über)\s.*))$/su
const QUOTED = /^(['"])(.*)\1$/s
const QUOTED_RELAYED = /^(['"])(.+?)\1(\s+(?:via|über)\s.*)$/su
const LABELLED = /^\p{L}{1,12}[:：]\s*(['"].*['"])$/u
const ADDRESS_IN = /\s*[<([][^<>()[\]]*@[^<>()[\]]*[>)\]]/g
const PLACEHOLDER = /\*\|[^|]*\|\*/

const unquoted = (text: string) => {
  while (QUOTED.test(text)) text = text.replace(QUOTED, '$2').trim()
  return text.replace(QUOTED_RELAYED, '$2$3')
}

const spellings = (word: string) => [fold(word), spelledOut(word)].map((w) => w.replace(/[^a-z]/g, ''))

function namesThem(last: string, first: string, address: string): boolean {
  const local = fold(localOf(address)).replace(/[^a-z]/g, '')
  const words = [first.split(/\s/).find((word) => !isTitle(word)) ?? '', ...last.split(/[\s-]/)]
  return words.some((word) => spellings(word).some((spelled) => spelled.length > 2 && local.includes(spelled)))
}

function firstNameFirst(text: string, address?: string): string {
  const [, own = text, added = ''] = text.match(ADDED) ?? []
  const [, last, first] = own.match(LAST_FIRST) ?? []
  const flips = first && isFirstName(first.trim()) && (!address || namesThem(last, first, address))
  return flips ? `${first.trim()} ${last.trim()}${added}` : text
}

export function nameOf(name: string | undefined, address?: string): string {
  const text = unquoted((name ?? '').replace(/\s+/g, ' ').trim().replace(LABELLED, '$1'))
    .replace(ADDRESS_IN, '')
    .replace(/^[\s,;]+|[\s,;]+$/g, '')
  if (PLACEHOLDER.test(text) || (address && text.toLowerCase() === address.toLowerCase()) || isAddress(text)) return ''
  return firstNameFirst(text, address)
}

const ROLES = new Set('info kontakt contact hello hallo hi mail office team support service help sales admin newsletter news billing invoice invoices rechnung post buero büro jobs hr press presse'.split(' '))

export const isRoleAddress = (address: string): boolean => ROLES.has(localOf(address).split('+')[0].toLowerCase()) || isRobot(address)

const capitalized = (word: string) => word && word[0].toUpperCase() + word.slice(1)

export function firstNameOf(p: { name?: string | null; address?: string | null }): string {
  if (!p.name?.trim() && p.address && isRoleAddress(p.address)) return p.address
  const name = p.name?.trim() ? firstNameFirst(p.name.trim(), p.address ?? undefined) : localOf(p.address ?? '').split(/[._-]/)[0]
  const words = name.split(/[\s,]+/).filter(Boolean)
  while (words.length > 1 && isTitle(words[0])) words.shift()
  return capitalized(words[0] ?? '')
}

export function nameInAddress(address: string): string {
  const words = localOf(address).split('+')[0].split(/[._]/)
  const spelled = words.length > 1 && words.every((word) => /^\p{L}{2,}(?:-\p{L}{2,})*$/u.test(word) && !ROLES.has(word.toLowerCase()))
  return spelled && !isRobot(address) ? words.map((word) => word.split('-').map(capitalized).join('-')).join(' ') : ''
}

export const givenAndFamily = (name: string) => {
  const [given = '', ...rest] = name.split(/\s+/).filter(Boolean)
  return { given, family: rest.join(' ') }
}

export function byUse(texts: (string | null | undefined)[]): string[] {
  const counts = new Map<string, number>()
  for (const text of texts) if (text?.trim()) counts.set(text.trim(), (counts.get(text.trim()) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).map(([text]) => text)
}

export const mostOften = (names: (string | null | undefined)[]) => byUse(names)[0] ?? ''

export function named<P extends { name?: string; address?: string }>(person: P): P {
  const name = nameOf(person.name, person.address)
  return name === (person.name ?? '') ? person : { ...person, name }
}

export function domainOf(address: string | null | undefined): string {
  const text = address ?? ''
  return text.slice(text.lastIndexOf('@') + 1).toLowerCase()
}

export function localOf(address: string): string {
  const at = address.lastIndexOf('@')
  return at < 0 ? address : address.slice(0, at)
}

export const isRobot = (address: string): boolean =>
  /(^|[.@_+-])(no-?reply|do-?not-?reply)([.@_+-]|$)|^(mailer-daemon|postmaster|bounces?|notifications?)\b/i.test(address)

export const GMAIL_DOMAINS = ['gmail.com', 'googlemail.com']
export const PERSONAL_MICROSOFT_DOMAINS = ['outlook.com', 'outlook.de', 'hotmail.com', 'hotmail.de', 'live.com', 'live.de', 'msn.com']

const FREE_MAIL = new Set([
  ...GMAIL_DOMAINS,
  ...PERSONAL_MICROSOFT_DOMAINS,
  ...'icloud.com me.com mac.com yahoo.com yahoo.de aol.com gmx.de gmx.net gmx.at gmx.ch gmx.com web.de t-online.de freenet.de posteo.de posteo.net mailbox.org proton.me protonmail.com pm.me tutanota.com tuta.io fastmail.com hey.com bluewin.ch'.split(' '),
])

export const isFreeMail = (domain: string): boolean => FREE_MAIL.has(domain.toLowerCase())

export function workDomain(address: string): string | null {
  const domain = address.includes('@') && domainOf(address)
  return domain && !isFreeMail(domain) ? domain : null
}

export const mailProxies = (proxies: string[]): string[] => proxies.filter((p) => /^smtp:/i.test(p)).map((p) => p.slice(5))

export const bareId = (messageId: string): string => messageId.replace(/^<|>$/g, '')

export const bracketed = (messageId: string): string => `<${bareId(messageId)}>`

export const idQuery = (messageId: string): string => `rfc822msgid:${bareId(messageId)}`

export const midOf = (messageId: string): string => `mid:${encodeURIComponent(bareId(messageId))}`

export function messageOfLink(url: string | null | undefined): string | null {
  const link = String(url ?? '').match(/^(?:mid:([^/]+)|message:(?:\/\/)?(.+)$)/i)
  try {
    const id = link && bareId(decodeURIComponent(link[1] ?? link[2]))
    return id ? `<${id}>` : null
  } catch {
    return null
  }
}

export const messageIdFor = (email: string, local: string = crypto.randomUUID()): string => `<${local}@${domainOf(email)}>`
