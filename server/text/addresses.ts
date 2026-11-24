// Address rules shared by the server (rejects bad input) and the window (marks bad input while typing), and what an
// address's parts say: its domain, whether anyone reads it, whether it is at a consumer mail provider.
import { fold, spelledOut } from './fold.ts'

const PART = String.raw`[^\s@<>",;]+`
const LABEL = String.raw`[^\s@<>",;.]+`
const ADDRESS = new RegExp(`^${PART}@${LABEL}(?:\\.${LABEL})*$`)

/**
 * Whether `text` is a single bare address: one @ with text on both sides and no space, quote, bracket, comma or semicolon,
 * and no empty part between the domain's dots. The domain needs no dot (user@localhost, intranet hosts).
 */
export const isAddress = (text: unknown): text is string => typeof text === 'string' && text.length <= 254 && ADDRESS.test(text)

/** What someone is called where they are shown: their name, else their address. */
export const displayName = (p: { name?: string | null; address?: string | null }): string => p.name || p.address || ''

/** Whether someone is the user: their address, in any case, is one of `addresses` (all the user's accounts' and send-as ones). */
export function ownBy(addresses: Iterable<string | null | undefined>): (p: { address?: string | null }) => boolean {
  const mine = new Set([...addresses].flatMap((a) => (a ? [a.toLowerCase()] : [])))
  return (p) => mine.has(p.address?.toLowerCase() ?? '')
}

/** The identity (lower-cased `email`) that mail to `people` is answered from: the first of them, in order, that is one of `own`. */
export const answeringAs = <I extends { email: string }>(people: { address?: string | null }[], own: I[]): I | undefined =>
  people.map((p) => own.find((identity) => identity.email === p.address?.toLowerCase())).find(Boolean)

type Entry = { name?: string; address?: string; group?: Entry[] }

/**
 * The people in address headers as mailparser parses them: a group (`Board: anna@x, ben@x;`) as its members, and
 * `undisclosed-recipients:;` as nobody.
 */
export const peopleIn = (field: { value?: Entry[] } | { value?: Entry[] }[] | undefined): Entry[] =>
  [field ?? []].flat().flatMap((header) => header.value ?? []).flatMap((entry) => entry.group ?? [entry])

/** Someone as a To, Cc or Bcc line writes them: `Carla <carla@example.com>`, quoting a name only where it needs it ("Weber, Jonas"). */
export const formatPerson = (p: { name?: string; address?: string }): string =>
  p.name ? `${/[,;:@<>"()[\]\\]/.test(p.name) ? `"${p.name.replace(/(["\\])/g, '\\$1')}"` : p.name} <${p.address}>` : (p.address ?? '')

/** An address as given (typed, posted, read from a card), trimmed and lower-cased, as addresses are compared and kept. */
export const addressKey = (value: unknown): string => String(value ?? '').trim().toLowerCase()

/** The address of a value written as `mailto:…` or bare, as iCalendar and vCard name people: trimmed and in lower case. */
export const mailtoAddress = (value: string) => addressKey(value.trim().replace(/^mailto:/i, ''))

/** The lower-cased address of a recipient entry, either `Name <address>` or a bare address. */
export const addressIn = (entry: string): string => addressKey(entry.match(/<([^>]*)>\s*$/)?.[1] ?? entry)

/** Splits an entry after an `<address>` that is followed by more text without a comma: "Jonas <j@x.com> Anna <a@x.com>". */
function afterAddress(entry: string): string[] {
  let quoted = false
  for (let i = 0; i < entry.length; i++) {
    if (entry[i] === '\\' && quoted) i++
    else if (entry[i] === '"') quoted = !quoted
    else if (entry[i] === '>' && !quoted && /^\s+[^\s(]/.test(entry.slice(i + 1))) return [entry.slice(0, i + 1), ...afterAddress(entry.slice(i + 1).trim())]
  }
  return [entry]
}

// An entry: text up to a comma, semicolon or line break outside quotes and <…>; a quote or <…> still open runs to the end.
const ENTRY = /(?:"(?:[^"\\]|\\.)*(?:"|$)|<[^>]*(?:>|$)|[^,;\n])+/g

/**
 * The entries of a To, Cc or Bcc line, split at commas, semicolons and line breaks outside quotes. A line writes a name
 * with a comma in quotes ("Weber, Jonas" <…>), as `formatPerson` does.
 */
export const entriesIn = (line: string): string[] => (line.match(ENTRY)?.map((p) => p.trim()).filter(Boolean) ?? []).flatMap(afterAddress)

/** Where the complete entries of a line being typed end: just after its last separator, or 0 before the first. */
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

/**
 * The name and lower-cased address in an entry or a header's value: `Name <address>`, Outlook's `Name [mailto:address]`,
 * or an address in the text, with the name as `nameOf` gives it. Text with no address is all address, as a chip shows it.
 */
export function personIn(entry: string): { name: string; address: string } {
  const text = entry.trim()
  const address = (text.match(BRACKETED)?.[1] ?? text.match(/<([^<>]*)>$/)?.[1] ?? text.match(BARE)?.[0])?.trim().toLowerCase()
  return address ? { name: nameOf(text.replace(BRACKETS, ''), address), address } : { name: '', address: text }
}

/**
 * The entries in text typed or pasted into a field, where Outlook's "Weber, Jonas <…>" is one person: written as a
 * line writes them, the name quoted.
 */
export function typedRecipients(text: string) {
  const found: string[] = []
  for (const part of entriesIn(text)) {
    const last = found.at(-1)
    if (last && !/[@<]/.test(last) && /^[^"<]+</.test(part)) found[found.length - 1] = formatPerson(personIn(`${last}, ${part}`))
    else found.push(part)
  }
  return found
}

/** Whether an entry is a bare address or a name with an <address>. */
export const isRecipient = (entry: string): boolean => isAddress(addressIn(entry))

/** The addresses of a To, Cc or Bcc line, in lower case. */
export const addressesIn = (line: string | null | undefined): string[] => entriesIn(line ?? '').map(addressIn)

/** The people a line names who have a valid address: "Anna <anna@example.com>, ben@example.com". */
export const peopleOnLine = (line: string | null | undefined): { name: string; address: string }[] =>
  entriesIn(line ?? '')
    .filter(isRecipient)
    .map((entry) => ({ name: personIn(entry).name.trim(), address: addressIn(entry) }))

/** `line` without the entries whose address is in `leave`. */
export const lineWithout = (line: string | null | undefined, leave: Iterable<string>): string => {
  const left = new Set(leave)
  return entriesIn(line ?? '').filter((entry) => !left.has(addressIn(entry))).join(', ')
}

/** The valid addresses a message goes to, in To, Cc and Bcc. */
export const addressedTo = (d: { to?: string | null; cc?: string | null; bcc?: string | null }): string[] =>
  [d.to, d.cc, d.bcc].flatMap((line) => entriesIn(line ?? '')).filter(isRecipient).map(addressIn)

const TITLE = /^(?:dr|doktor|prof|professor|professorin|mag|dipl|ing|med|herr|herrn|frau|mr|mrs|ms|mx|miss|mister|sir)\.?$|^(?:dr|prof)\.[\p{L}.]*$/iu

/** Whether a word is a title before a name: "Dr.", "Herr", "Mrs", "Dr.med.". */
export const isTitle = (word: string): boolean => TITLE.test(word)

// What follows a comma in a name that isn't a first name: "Acme, Inc.", "King, Jr.", "Steinhauer Melissa, Frau".
const SUFFIX = /^(?:inc|ltd|llc|plc|corp|co|gmbh|ag|kg|se|sa|bv|nv|ug|e\.?\s?v|jr|sr|i{2,3}|iv|phd|md|esq)\.?$/i
const isFirstName = (word: string) => !SUFFIX.test(word) && !isTitle(word)
const WORD = String.raw`\p{L}[\p{L}\p{M}'’.\- ]*`
const LAST_FIRST = new RegExp(`^(${WORD}),\\s*(${WORD})$`, 'u')
// What follows the person's own name: the group or service that sent it on, or the organisation they are at.
const ADDED = /^(.*?)(\s+(?:\(.*\)|\[.*\]|(?:via|über)\s.*))$/su
const QUOTED = /^(['"])(.*)\1$/s
// A relayed name quotes the person: "'Dan' via Announcements".
const QUOTED_RELAYED = /^(['"])(.+?)\1(\s+(?:via|über)\s.*)$/su
// Outlook's address book can store a pasted header line as the name: "An: 'Anna'".
const LABELLED = /^\p{L}{1,12}[:：]\s*(['"].*['"])$/u
const ADDRESS_IN = /\s*[<([][^<>()[\]]*@[^<>()[\]]*[>)\]]/g
// A newsletter's field left unfilled: "*|FNAME|*".
const PLACEHOLDER = /\*\|[^|]*\|\*/

const unquoted = (text: string) => {
  while (QUOTED.test(text)) text = text.replace(QUOTED, '$2').trim()
  return text.replace(QUOTED_RELAYED, '$2$3')
}

/** A name's letters as an address may spell them: folded, and with German umlauts written out (Plößer as ploesser). */
const spellings = (word: string) => [fold(word), spelledOut(word)].map((w) => w.replace(/[^a-z]/g, ''))

/**
 * Whether "Last, First" names the person at `address`: their address spells their first name or a word of their last,
 * which an address such as support@ or one of a company's ("Laura, Direct Ferries") doesn't.
 */
function namesThem(last: string, first: string, address: string): boolean {
  const local = fold(localOf(address)).replace(/[^a-z]/g, '')
  const words = [first.split(/\s/).find((word) => !isTitle(word)) ?? '', ...last.split(/[\s-]/)]
  return words.some((word) => spellings(word).some((spelled) => spelled.length > 2 && local.includes(spelled)))
}

/** "Last, First" as "First Last", keeping what follows the name ("Opitz, Timm (Allianz)" as "Timm Opitz (Allianz)"). */
function firstNameFirst(text: string, address?: string): string {
  const [, own = text, added = ''] = text.match(ADDED) ?? []
  const [, last, first] = own.match(LAST_FIRST) ?? []
  const flips = first && isFirstName(first.trim()) && (!address || namesThem(last, first, address))
  return flips ? `${first.trim()} ${last.trim()}${added}` : text
}

/**
 * The name a mail header gives someone, as a person would write it: without the quotes, labels and addresses mail apps
 * leave in, first name first where Exchange writes "Last, First", and none at all where it is only an address.
 */
export function nameOf(name: string | undefined, address?: string): string {
  const text = unquoted((name ?? '').replace(/\s+/g, ' ').trim().replace(LABELLED, '$1'))
    .replace(ADDRESS_IN, '')
    .replace(/^[\s,;]+|[\s,;]+$/g, '')
  if (PLACEHOLDER.test(text) || (address && text.toLowerCase() === address.toLowerCase()) || isAddress(text)) return ''
  return firstNameFirst(text, address)
}

// Address local parts that name a role, not a person.
const ROLES = new Set('info kontakt contact hello hallo hi mail office team support service help sales admin newsletter news billing invoice invoices rechnung post buero büro jobs hr press presse'.split(' '))

/** Whether an address is a role's (info@, support@, a no-reply one) rather than a person's. */
export const isRoleAddress = (address: string): boolean => ROLES.has(localOf(address).split('+')[0].toLowerCase()) || isRobot(address)

/**
 * What to call someone: the first word of their name past any title ("Dr. Anna Müller", "Weber, Jonas"), else of their
 * address, or a role's whole address.
 */
export function firstNameOf(p: { name?: string | null; address?: string | null }): string {
  if (!p.name?.trim() && p.address && isRoleAddress(p.address)) return p.address
  const name = p.name?.trim() ? firstNameFirst(p.name.trim(), p.address ?? undefined) : localOf(p.address ?? '').split(/[._-]/)[0]
  const words = name.split(/[\s,]+/).filter(Boolean)
  while (words.length > 1 && isTitle(words[0])) words.shift()
  const word = words[0] ?? ''
  return word && word[0].toUpperCase() + word.slice(1)
}

/** Splits a full name as Outlook and Apple show it: first word given name, the rest family name. A Western-name guess, so an unchanged name keeps its existing parts. */
export const givenAndFamily = (name: string) => {
  const [given = '', ...rest] = name.split(/\s+/).filter(Boolean)
  return { given, family: rest.join(' ') }
}

/** The name given most often, or ''. */
export function mostOften(names: (string | null | undefined)[]) {
  const counts = new Map<string, number>()
  for (const name of names) if (name?.trim()) counts.set(name.trim(), (counts.get(name.trim()) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

/** Someone from a mail header with their name as `nameOf` gives it. */
export function named<P extends { name?: string; address?: string }>(person: P): P {
  const name = nameOf(person.name, person.address)
  return name === (person.name ?? '') ? person : { ...person, name }
}

/** The lower-cased part of an address after its last @; text without an @ is taken as a domain already (smtp.mailfrom may be one). */
export function domainOf(address: string | null | undefined): string {
  const text = address ?? ''
  return text.slice(text.lastIndexOf('@') + 1).toLowerCase()
}

/** The part of an address before its last @, as written; text without an @ is taken as one already. */
export function localOf(address: string): string {
  const at = address.lastIndexOf('@')
  return at < 0 ? address : address.slice(0, at)
}

/**
 * Whether nobody reads mail to an address: a no-reply one (noreply@github.com, billing-noreply@shop.example), bounces
 * and notifications. Never suggested as a recipient or shown as a person's other address, and asked about before sending.
 */
export const isRobot = (address: string): boolean =>
  /(^|[.@_+-])(no-?reply|do-?not-?reply)([.@_+-]|$)|^(mailer-daemon|postmaster|bounces?|notifications?)\b/i.test(address)

export const GMAIL_DOMAINS = ['gmail.com', 'googlemail.com']
/** Outlook.com's domains, whose accounts are personal Microsoft ones, of no organisation. */
export const PERSONAL_MICROSOFT_DOMAINS = ['outlook.com', 'outlook.de', 'hotmail.com', 'hotmail.de', 'live.com', 'live.de', 'msn.com']

/** Consumer mail domains, which say nothing about where someone works. */
const FREE_MAIL = new Set([
  ...GMAIL_DOMAINS,
  ...PERSONAL_MICROSOFT_DOMAINS,
  ...'icloud.com me.com mac.com yahoo.com yahoo.de aol.com gmx.de gmx.net gmx.at gmx.ch gmx.com web.de t-online.de freenet.de posteo.de posteo.net mailbox.org proton.me protonmail.com pm.me tutanota.com tuta.io fastmail.com hey.com bluewin.ch'.split(' '),
])

export const isFreeMail = (domain: string): boolean => FREE_MAIL.has(domain.toLowerCase())

/** The domain of an address that says where someone works; null at a consumer mail provider or for no address. */
export function workDomain(address: string): string | null {
  const domain = address.includes('@') && domainOf(address)
  return domain && !isFreeMail(domain) ? domain : null
}

/** The mail addresses among Exchange's `proxyAddresses`, those written `smtp:`, as its directory and Graph give them. */
export const mailProxies = (proxies: string[]): string[] => proxies.filter((p) => /^smtp:/i.test(p)).map((p) => p.slice(5))

/** A Message-ID (or Content-ID) without its angle brackets. */
export const bareId = (messageId: string): string => messageId.replace(/^<|>$/g, '')

/** A Message-ID in angle brackets, whether it came with them or without. */
export const bracketed = (messageId: string): string => `<${bareId(messageId)}>`

/** The search, in Gmail's syntax and Dispatch's, for the message with this Message-ID. */
export const idQuery = (messageId: string): string => `rfc822msgid:${bareId(messageId)}`

/** A Message-ID as an RFC 2392 `mid:` URL (ID without angle brackets, URL-encoded), which tasks and events keep as a link to their mail. */
export const midOf = (messageId: string): string => `mid:${encodeURIComponent(bareId(messageId))}`

/** The Message-ID, in angle brackets, that a `mid:` URL or Apple Mail's `message:` link names; null for any other URL. */
export function messageOfLink(url: string | null | undefined): string | null {
  const link = String(url ?? '').match(/^(?:mid:([^/]+)|message:(?:\/\/)?(.+)$)/i)
  try {
    const id = link && bareId(decodeURIComponent(link[1] ?? link[2]))
    return id ? `<${id}>` : null
  } catch {
    return null
  }
}

/** A Message-ID at the domain of `email`, with `local` or a new random local part. */
export const messageIdFor = (email: string, local: string = crypto.randomUUID()): string => `<${local}@${domainOf(email)}>`
