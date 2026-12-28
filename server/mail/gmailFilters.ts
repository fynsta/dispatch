import { gmail } from '../accounts/apis.ts'
import { t } from '../text/words.ts'
import type { Account } from '../accounts/accounts.ts'
import { forGmail } from './criteria.ts'
import { labels, type GmailLabel } from './gmail.ts'
import { listed, readRule, type Listed, type NewRule } from './rules.ts'

type GmailFilter = {
  id: string
  criteria?: { from?: string; to?: string; subject?: string; query?: string; negatedQuery?: string; hasAttachment?: boolean }
  action?: { addLabelIds?: string[]; removeLabelIds?: string[]; forward?: string }
}

const listGmailFilters = async (account: Account): Promise<GmailFilter[]> => (await gmail(account, 'settings/filters')).filter ?? []

export async function list(account: Account): Promise<Listed> {
  const filters = await listGmailFilters(account)
  const byId = new Map((await labels(account)).map((l) => [l.id, l]))
  return listed(filters, (f) => fromGmail(f, byId), (f) => describeGmail(f, byId))
}

function fromGmail({ id, criteria = {}, action = {} }: GmailFilter, byId: Map<string, GmailLabel>) {
  const KNOWN = ['from', 'to', 'subject', 'query', 'negatedQuery', 'hasAttachment']
  if (Object.keys(criteria).some((k) => !KNOWN.includes(k))) return null
  const when = {
    ...(criteria.from && { from: criteria.from }),
    ...(criteria.to && { to: criteria.to }),
    ...(criteria.subject && { subject: criteria.subject }),
    ...(criteria.query && { search: criteria.query }),
    ...(criteria.negatedQuery && { unless: criteria.negatedQuery.replace(/^\{(.*)\}$/s, '$1') }),
    ...(criteria.hasAttachment && { attachment: true }),
  }
  const add = action.addLabelIds ?? []
  const remove = action.removeLabelIds ?? []
  const own = add.filter((l) => byId.get(l)?.type === 'user')
  const system = add.filter((l) => byId.get(l)?.type !== 'user')
  if (own.length > 1 || system.some((l) => !['STARRED', 'TRASH'].includes(l)) || remove.some((l) => !['INBOX', 'UNREAD'].includes(l))) return null
  const label = own.length ? (byId.get(own[0]) as GmailLabel).name : null
  const then = {
    ...(label && (remove.includes('INBOX') ? { folder: label } : { label })),
    ...(!own.length && remove.includes('INBOX') && { archive: true }),
    ...(remove.includes('UNREAD') && { read: true }),
    ...(system.includes('STARRED') && { star: true }),
    ...(system.includes('TRASH') && { trash: true }),
    ...(action.forward && { forward: action.forward }),
  }
  return readRule(id, when, then)
}

export async function forwardsTo(account: Account): Promise<string[]> {
  const { forwardingAddresses = [] }: { forwardingAddresses?: { forwardingEmail: string; verificationStatus: string }[] } = await gmail(account, 'settings/forwardingAddresses')
  return forwardingAddresses.filter((f) => f.verificationStatus === 'accepted').map((f) => f.forwardingEmail.toLowerCase())
}

function describeGmail({ criteria = {}, action = {} }: GmailFilter, byId: Map<string, GmailLabel>) {
  const parts = Object.entries(criteria).map(([k, v]) => (v === true ? k : `${k}: ${v}`))
  const name = (l: string) => byId.get(l)?.name ?? l
  const does = [
    ...(action.addLabelIds ?? []).map((l) => `add ${name(l)}`),
    ...(action.removeLabelIds ?? []).map((l) => `remove ${name(l)}`),
    ...(action.forward ? [`forward to ${action.forward}`] : []),
  ]
  return `${parts.join(', ') || 'Any mail'} → ${does.join(', ') || 'nothing'}`
}

export async function save(account: Account, { when, then }: NewRule, id?: string | null): Promise<string> {
  const byName = new Map((await labels(account, { fresh: true })).map((l) => [l.name, l]))
  const labelled = then.folder ?? then.label
  const label = labelled && byName.get(labelled)
  if (labelled && !label) throw new Error(t('Gmail has no label “{label}”.', { label: labelled }))
  if (then.forward && !(await forwardsTo(account)).includes(then.forward)) throw new Error(t('Gmail forwards only to addresses confirmed under Forwarding in its settings.'))
  // Gmail filters can't send mail to Spam (Google refuses the SPAM label in them), so it goes to Trash.
  const trash = then.trash || then.spam
  const body = {
    criteria: {
      ...((when.senders || when.sender || when.from) && { from: when.senders?.join(' OR ') ?? when.sender ?? when.from }),
      ...(when.to && { to: when.to }),
      ...(when.subject && { subject: when.subject }),
      ...(when.search && { query: forGmail(when.search) }),
      ...(when.unless && { negatedQuery: `{${when.unless}}` }),
      ...(when.attachment && { hasAttachment: true }),
    },
    action: {
      addLabelIds: [...(label ? [label.id] : []), ...(then.star ? ['STARRED'] : []), ...(trash ? ['TRASH'] : [])],
      removeLabelIds: [...(then.folder || then.archive || trash ? ['INBOX'] : []), ...(then.read ? ['UNREAD'] : [])],
      ...(then.forward && { forward: then.forward }),
    },
  }
  // Gmail filters are immutable and Gmail refuses one identical to another: a change keeps the matching filter or makes one, then deletes the old.
  const same = (await listGmailFilters(account)).find((filter) => sameFilter(filter, body))
  const made = same ?? (await gmail(account, 'settings/filters', { method: 'POST', settings: true, body }))
  if (id && id !== made.id) await remove(account, id)
  return made.id
}

function sameFilter(one: Omit<GmailFilter, 'id'>, other: Omit<GmailFilter, 'id'>) {
  const key = ({ criteria = {}, action = {} }: Omit<GmailFilter, 'id'>) => {
    const add = [...(action.addLabelIds ?? [])].sort()
    const remove = (action.removeLabelIds ?? []).filter((l) => !(l === 'INBOX' && add.includes('TRASH'))).sort()
    return JSON.stringify([Object.entries(criteria).sort(), add, remove, action.forward ?? null])
  }
  return key(one) === key(other)
}

export const remove = (account: Account, id: string): Promise<unknown> => gmail(account, `settings/filters/${encodeURIComponent(id)}`, { method: 'DELETE', settings: true })
