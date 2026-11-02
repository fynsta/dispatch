import { addressIn } from '../../../server/mail/addresses.ts'
import type { Contact, Draft } from '../api'
import { recipients } from './drafts'

/** How many recipients a reply to all has before it is asked about. */
export const MANY_RECIPIENTS = 8

/** What someone has been written to or heard from in, as the suggestions weigh it (three for each message sent), to count as often. */
export const OFTEN = 9

/** What a reply's draft knows of the message it answers, so sending can tell who a reply reaches that it needn't. */
export type Answering = NonNullable<Draft['answering']>

/** What to say before sending, each with what puts it right where there is something to do. */
export type Nudge =
  | { about: 'many'; count: number }
  | { about: 'list'; name: string }
  | { about: 'typo'; typed: string; suggestion: string }
  | { about: 'external'; addresses: string[] }

/** Domains people mistype, and what they meant. */
const DOMAIN_TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.co': 'gmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmal.com': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outloook.com': 'outlook.com',
  'outlook.con': 'outlook.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'iclod.com': 'icloud.com',
  'icloud.con': 'icloud.com',
  'gmx.ed': 'gmx.de',
  'web.ed': 'web.de',
}

/** Domains a company's mail is not on: everyone has an address there, so one more is nothing new. */
const OPEN_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com', 'gmx.de', 'gmx.net', 'web.de', 'proton.me', 'protonmail.com', 't-online.de'])

const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1)
const localOf = (address: string) => address.slice(0, address.lastIndexOf('@'))

/**
 * The domain an organisation has its addresses under, so eu.firma.de and firma.de are one: its last two labels, or three
 * where the second-to-last is a country's own, as in firma.co.uk.
 */
export function organisationOf(domain: string) {
  const labels = domain.split('.')
  const country = labels.length > 2 && labels.at(-1)!.length === 2 && labels.at(-2)!.length <= 3
  return labels.slice(country ? -3 : -2).join('.')
}

/** Whether `a` and `b` are one letter apart: one inserted, left out, changed, or two next to each other swapped. */
export function oneEditApart(a: string, b: string) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  const [long, short] = a.length > b.length ? [a, b] : [b, a]
  return long.slice(i + 1) === short.slice(i)
}

/** The address someone probably meant to type, if `address` looks like a slip: a known domain misspelled, or an address of often-written-to people one letter off. */
export function typoOf(address: string, contacts: Contact[]): string | undefined {
  if (contacts.some((c) => c.address.toLowerCase() === address)) return undefined
  const fixed = DOMAIN_TYPOS[domainOf(address)]
  if (fixed) return `${localOf(address)}@${fixed}`
  const domain = domainOf(address)
  // Short names differ by a letter often enough, as with ann and anna.
  if (localOf(address).length < 4) return undefined
  return contacts.find((c) => c.weight >= OFTEN && domainOf(c.address.toLowerCase()) === domain && oneEditApart(localOf(c.address.toLowerCase()), localOf(address)))?.address.toLowerCase()
}

/**
 * What a message about to go should be asked about first, if anything: a reply to all that reaches many, a reply that
 * reaches a mailing list, an address that looks mistyped, and a new outsider in a thread of the company's own.
 * `own` is what the message goes from and the account's other addresses; `waived` what was asked about already.
 */
export function nudgeFor(
  draft: Pick<Draft, 'to' | 'cc' | 'bcc' | 'inReplyTo' | 'answering'>,
  { own, contacts, waived }: { own: string[]; contacts: Contact[]; waived: ReadonlySet<string> },
): Nudge | undefined {
  const to = recipients(draft.to).map(addressIn)
  const cc = recipients(draft.cc ?? '').map(addressIn)
  const all = [...new Set([...to, ...cc, ...recipients(draft.bcc ?? '').map(addressIn)])].filter((a) => a.includes('@') && !own.includes(a))
  const { answering } = draft
  const known = new Set(answering?.people)

  if (!waived.has('many') && draft.inReplyTo && cc.length && to.length + cc.length >= MANY_RECIPIENTS) return { about: 'many', count: to.length + cc.length }

  if (!waived.has('list') && answering?.list && [...to, ...cc].some((a) => answering.list!.addresses.includes(a))) return { about: 'list', name: answering.list.name }

  if (!waived.has('typo')) {
    for (const typed of all) {
      const suggestion = known.has(typed) ? undefined : typoOf(typed, contacts)
      if (suggestion && !all.includes(suggestion)) return { about: 'typo', typed, suggestion }
    }
  }

  if (!waived.has('external') && answering) {
    const company = own.length ? organisationOf(domainOf(own[0])) : ''
    const inside = (a: string) => organisationOf(domainOf(a)) === company
    if (company && !OPEN_DOMAINS.has(company) && answering.people.every(inside)) {
      const outsiders = all.filter((a) => !inside(a) && !known.has(a))
      if (outsiders.length) return { about: 'external', addresses: outsiders }
    }
  }
}

/** The recipients of `line` as it stands once those `leave` are out. */
export const without = (line = '', leave: string[]) => recipients(line).filter((r) => !leave.includes(addressIn(r))).join(', ')

/** `line` with the address `typed` replaced by `suggestion`, keeping the name it was written with, even one that is the address. */
export const corrected = (line = '', typed: string, suggestion: string) =>
  recipients(line).map((r) => (addressIn(r) !== typed ? r : /<[^>]*>\s*$/.test(r) ? r.replace(/<[^>]*>\s*$/, `<${suggestion}>`) : suggestion)).join(', ')

type Lines = Pick<Draft, 'to' | 'cc' | 'bcc'>

/**
 * The recipients once what `nudge` offers is done: the sender alone, the list taken out (the sender in its place if
 * nobody is left), the address meant, or the outsiders out. Undefined where there is nothing to offer, as for a list
 * that sends its mail as itself.
 */
export function fixed(draft: Lines & Pick<Draft, 'answering'>, nudge: Nudge): Lines | undefined {
  const sender = draft.answering?.sender
  if (nudge.about === 'many') return sender ? { to: sender, cc: '', bcc: draft.bcc } : undefined
  if (nudge.about === 'list') {
    const list = draft.answering?.list?.addresses ?? []
    const [to, cc] = [without(draft.to, list), without(draft.cc, list)]
    if (to || cc) return { to, cc, bcc: draft.bcc }
    return sender ? { to: sender, cc, bcc: draft.bcc } : undefined
  }
  if (nudge.about === 'typo') {
    const fix = (line: string) => corrected(line, nudge.typed, nudge.suggestion)
    return { to: fix(draft.to), cc: fix(draft.cc), bcc: fix(draft.bcc) }
  }
  const out = (line: string) => without(line, nudge.addresses)
  return { to: out(draft.to), cc: out(draft.cc), bcc: out(draft.bcc) }
}
