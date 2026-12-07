import { addressesIn, addressIn, domainOf, entriesIn, formatPerson, lineWithout, localOf, personIn } from '../../../server/text/addresses.ts'
import { organisationOf } from '../../../server/net/hosts.ts'
import { oneEditApart } from '../../../server/text/typos.ts'
import type { Contact } from '../../../server/api/people.js'
import type { Draft } from '../../../server/api/compose.js'

export const MANY_RECIPIENTS = 8

const FREQUENT_CONTACT_WEIGHT = 9

export type Answering = NonNullable<Draft['answering']>

export type Nudge =
  | { about: 'many'; count: number }
  | { about: 'list'; name: string }
  | { about: 'typo'; typed: string; suggestion: string }
  | { about: 'external'; addresses: string[] }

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

export function typoOf(address: string, contacts: Contact[]): string | undefined {
  if (contacts.some((c) => c.address.toLowerCase() === address)) return undefined
  const fixed = DOMAIN_TYPOS[domainOf(address)]
  if (fixed) return `${localOf(address)}@${fixed}`
  const domain = domainOf(address)
  if (localOf(address).length < 4) return undefined
  return contacts.find((c) => c.weight >= FREQUENT_CONTACT_WEIGHT && domainOf(c.address) === domain && oneEditApart(localOf(c.address.toLowerCase()), localOf(address)))?.address.toLowerCase()
}

export function nudgeFor(
  draft: Pick<Draft, 'to' | 'cc' | 'bcc' | 'inReplyTo' | 'answering'>,
  { from, isOwn, contacts, waived }: { from: string; isOwn: (p: { address: string }) => boolean; contacts: Contact[]; waived: ReadonlySet<string> },
): Nudge | undefined {
  const to = addressesIn(draft.to)
  const cc = addressesIn(draft.cc)
  const all = [...new Set([...to, ...cc, ...addressesIn(draft.bcc)])].filter((a) => a.includes('@') && !isOwn({ address: a }))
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
    const company = organisationOf(from)
    const inside = (a: string) => organisationOf(a) === company
    if (company && answering.people.every(inside)) {
      const outsiders = all.filter((a) => !inside(a) && !known.has(a))
      if (outsiders.length) return { about: 'external', addresses: outsiders }
    }
  }
}

export const corrected = (line = '', typed: string, suggestion: string) =>
  entriesIn(line).map((r) => (addressIn(r) !== typed ? r : formatPerson({ ...personIn(r), address: suggestion }))).join(', ')

type Lines = Pick<Draft, 'to' | 'cc' | 'bcc'>

export function fixed(draft: Lines & Pick<Draft, 'answering'>, nudge: Nudge): Lines | undefined {
  const sender = draft.answering?.sender
  if (nudge.about === 'many') return sender ? { to: sender, cc: '', bcc: draft.bcc } : undefined
  if (nudge.about === 'list') {
    const list = draft.answering?.list?.addresses ?? []
    const [to, cc] = [lineWithout(draft.to, list), lineWithout(draft.cc, list)]
    if (to || cc) return { to, cc, bcc: draft.bcc }
    return sender ? { to: sender, cc, bcc: draft.bcc } : undefined
  }
  if (nudge.about === 'typo') {
    const fix = (line: string) => corrected(line, nudge.typed, nudge.suggestion)
    return { to: fix(draft.to), cc: fix(draft.cc), bcc: fix(draft.bcc) }
  }
  const out = (line: string) => lineWithout(line, nudge.addresses)
  return { to: out(draft.to), cc: out(draft.cc), bcc: out(draft.bcc) }
}
