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

/** The lower-cased address of a recipient entry, either `Name <address>` or a bare address. */
export const addressIn = (entry: string): string => (entry.match(/<([^>]*)>\s*$/)?.[1] ?? entry).trim().toLowerCase()

// What follows a comma in a name that isn't a first name: "Acme, Inc.", "King, Jr.", "Steinhauer Melissa, Frau".
const NOT_FIRST_NAME = /^(?:inc|ltd|llc|plc|corp|co|gmbh|ag|kg|se|sa|bv|nv|ug|e\.?\s?v|jr|sr|i{2,3}|iv|phd|md|esq|frau|herr|mr|mrs|ms|mx|dr|prof)\.?$/i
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
  const local = fold(address.split('@')[0]).replace(/[^a-z]/g, '')
  const words = [first.replace(/^(?:dr|prof)\.?\s+/i, '').split(/\s/)[0], ...last.split(/[\s-]/)]
  return words.some((word) => spellings(word).some((spelled) => spelled.length > 2 && local.includes(spelled)))
}

/** "Last, First" as "First Last", keeping what follows the name ("Opitz, Timm (Allianz)" as "Timm Opitz (Allianz)"). */
function firstNameFirst(text: string, address?: string): string {
  const [, own = text, added = ''] = text.match(ADDED) ?? []
  const [, last, first] = own.match(LAST_FIRST) ?? []
  const flips = first && !NOT_FIRST_NAME.test(first.trim()) && (!address || namesThem(last, first, address))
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

/** Whether an address is a no-reply one (noreply@github.com, do-not-reply@shop.example), not worth showing as a person's other address. */
export const takesNoReplies = (address: string): boolean => /(^|[.@_+-])(no-?reply|do-?not-?reply)([.@_+-]|$)/i.test(address)

/** Whether an address is automated (bounces, notifications): never suggested as a recipient. */
export const isRobot = (address: string): boolean => /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?)\b/i.test(address)

/** Consumer mail domains, which say nothing about where someone works. */
const FREE_MAIL = new Set(
  'gmail.com googlemail.com outlook.com hotmail.com hotmail.de live.com live.de msn.com icloud.com me.com mac.com yahoo.com yahoo.de aol.com gmx.de gmx.net gmx.at gmx.ch gmx.com web.de t-online.de freenet.de posteo.de posteo.net mailbox.org proton.me protonmail.com pm.me tutanota.com tuta.io fastmail.com hey.com bluewin.ch'.split(' '),
)

export const isFreeMail = (domain: string): boolean => FREE_MAIL.has(domain.toLowerCase())

/**
 * The organisation an address (or a domain) is at: its domain without subdomains, eu.firma.de and mail.firma.co.uk as
 * firma.de and firma.co.uk; '' at a consumer mail provider, which says nothing about where someone works.
 */
export function organisationOf(address: string): string {
  const domain = domainOf(address)
  if (!domain || isFreeMail(domain)) return ''
  const labels = domain.split('.')
  const country = labels.length > 2 && labels.at(-1)!.length === 2 && labels.at(-2)!.length <= 3
  return labels.slice(country ? -3 : -2).join('.')
}

/** A Message-ID (or Content-ID) without its angle brackets. */
export const bareId = (messageId: string): string => messageId.replace(/^<|>$/g, '')

/** A Message-ID in angle brackets, whether it came with them or without. */
export const bracketed = (messageId: string): string => `<${bareId(messageId)}>`

/** The search, in Gmail's syntax and Dispatch's, for the message with this Message-ID. */
export const idQuery = (messageId: string): string => `rfc822msgid:${bareId(messageId)}`

/** A Message-ID at the domain of `email`, with `local` or a new random local part. */
export const messageIdFor = (email: string, local: string = crypto.randomUUID()): string => `<${local}@${domainOf(email)}>`
