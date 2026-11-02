import { addressIn } from '../../../server/mail/addresses.ts'
import type { Contact, Draft } from '../api'
import { recipients } from './drafts'

/** Recipient count from which a reply to all triggers a nudge. */
export const MANY_RECIPIENTS = 8

/** Contact weight (suggestions count three per message sent) from which someone counts as a frequent correspondent. */
export const OFTEN = 9

/** What a reply draft knows about the message it answers; used to find recipients the reply needn't reach. */
export type Answering = NonNullable<Draft['answering']>

/** A warning to show before sending. */
export type Nudge =
  | { about: 'many'; count: number }
  | { about: 'list'; name: string }
  | { about: 'typo'; typed: string; suggestion: string }
  | { about: 'external'; addresses: string[] }

/** Commonly mistyped domains mapped to the intended one. */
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

/** Public mail providers, which are never a company's own domain. */
const OPEN_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com', 'gmx.de', 'gmx.net', 'web.de', 'proton.me', 'protonmail.com', 't-online.de'])

const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1)
const localOf = (address: string) => address.slice(0, address.lastIndexOf('@'))

/** The organisation's base domain, so eu.firma.de and firma.de match: the last two labels, or three for firma.co.uk. */
export function organisationOf(domain: string) {
  const labels = domain.split('.')
  const country = labels.length > 2 && labels.at(-1)!.length === 2 && labels.at(-2)!.length <= 3
  return labels.slice(country ? -3 : -2).join('.')
}

/** Whether `a` and `b` differ by one insertion, deletion, substitution or adjacent swap. */
export function oneEditApart(a: string, b: string) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  const [long, short] = a.length > b.length ? [a, b] : [b, a]
  return long.slice(i + 1) === short.slice(i)
}

/** The address probably meant if `address` looks mistyped: a misspelled known domain, or one letter off a frequent contact. */
export function typoOf(address: string, contacts: Contact[]): string | undefined {
  if (contacts.some((c) => c.address.toLowerCase() === address)) return undefined
  const fixed = DOMAIN_TYPOS[domainOf(address)]
  if (fixed) return `${localOf(address)}@${fixed}`
  const domain = domainOf(address)
  // Short local parts differ by one letter legitimately (ann, anna).
  if (localOf(address).length < 4) return undefined
  return contacts.find((c) => c.weight >= OFTEN && domainOf(c.address.toLowerCase()) === domain && oneEditApart(localOf(c.address.toLowerCase()), localOf(address)))?.address.toLowerCase()
}

/**
 * The first nudge to show before sending, if any: a reply to all reaching many people, a reply reaching a mailing
 * list, a mistyped address, or a new outsider in an internal thread.
 * `own` is the sending address plus the account's others; `waived` holds the nudge kinds already dismissed.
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

/** The recipients of `line` without the addresses in `leave`. */
export const without = (line = '', leave: string[]) => recipients(line).filter((r) => !leave.includes(addressIn(r))).join(', ')

/** `line` with the address `typed` replaced by `suggestion`, keeping any display name. */
export const corrected = (line = '', typed: string, suggestion: string) =>
  recipients(line).map((r) => (addressIn(r) !== typed ? r : /<[^>]*>\s*$/.test(r) ? r.replace(/<[^>]*>\s*$/, `<${suggestion}>`) : suggestion)).join(', ')

type Lines = Pick<Draft, 'to' | 'cc' | 'bcc'>

/**
 * The recipients after applying the nudge's fix: the sender alone, the list removed (the sender instead if nobody is
 * left), the corrected address, or the outsiders removed. Undefined when there is no fix, e.g. a list that sends as itself.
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
