import { randomUUID } from 'node:crypto'
import { domainOf, isAddress } from '../text/addresses.ts'
import { organisationOf } from '../net/hosts.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import { localRules, saveLocalRules } from './rules.ts'
import { storedSetting } from '../settings.ts'
import { serverRuns } from '../link.ts'
import { gmail, graph } from '../accounts/apis.ts'
import { forgetGraphFolders, graphFolders, type GraphFolders } from './graphmail.ts'
import { identities } from './identities.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import * as sieve from './sieve.ts'
import { providerOf } from './providers.ts'
import { either, t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { Folders, type AutoReply, type AutoReplyState, type Filter, type Filters, type FilterThen, type FilterWhen, type Keeper } from '../api/mail.ts'
import type { Account } from '../accounts/accounts.ts'
import { describeFilter } from './filterwords.ts'
import { tokens } from '../query.ts'
import { forGmail } from './criteria.ts'
import * as mailFolders from './folders.ts'
import { ATTACHED } from './messages.ts'
import { filtersMoveInto } from './foldernames.ts'
import { MINUTE_MS } from '../text/dates.ts'

export type Rule = Filter & { when: { senders?: string[] }; then: { spam?: boolean }; name?: string }

export type ReplyCan = Omit<NonNullable<AutoReplyState>, 'value' | 'where'> & { where: Exclude<Keeper, 'dispatch'> }

type FilterCan = Omit<Filters, 'rules' | 'foreign'>

export type Listed = { rules: Rule[]; foreign: { id: string; description: string }[] }

type NewRule = Omit<Rule, 'id'>

export type Keeping = { list: (account: Account) => Promise<Listed>; save: (account: Account, rule: NewRule, id?: string | null) => Promise<string>; remove: (account: Account, id: string) => Promise<unknown> }

const WHEN: (keyof FilterWhen)[] = ['from', 'to', 'subject', 'words', 'unless', 'attachment']
const BY_SEARCH = WHEN.map((w) => (w === 'words' ? 'search' : w))
const THEN: (keyof FilterThen)[] = ['folder', 'label', 'archive', 'read', 'star', 'trash', 'forward']
const UNLABELLED = THEN.filter((t) => t !== 'label')
const keptHere = (): FilterCan => ({ where: 'dispatch', when: BY_SEARCH, then: UNLABELLED.filter((t) => t !== 'forward' || serverRuns()) })
const LABELS_TTL = 10 * MINUTE_MS
const SCRIPT = 'dispatch'
const REPLY_DAYS = 4

export async function capabilities(account: Account): Promise<{ autoReply: ReplyCan | null; filters: FilterCan }> {
  const { keeper } = providerOf(account)
  if (keeper === 'dispatch') return { autoReply: null, filters: keptHere() }
  if (keeper !== 'sieve') {
    const { where, audiences, stars } = keeper
    const gmail = where === 'google'
    return {
      autoReply: { where, audiences: audiences.filter((a) => a !== 'organisation' || organisationOf(account.email)), schedule: true },
      filters: { where, when: gmail ? BY_SEARCH : WHEN, then: (gmail ? THEN : UNLABELLED).filter((t) => t !== 'star' || stars) },
    }
  }
  const found = await sieve.available(account)
  if (!found) return { autoReply: null, filters: keptHere() }
  const has = (...names: string[]) => names.every((n) => found.extensions.includes(n))
  const NEEDS: Partial<Record<keyof FilterThen, string>> = { read: 'imap4flags', star: 'imap4flags', forward: 'copy' }
  return {
    autoReply: has('vacation') ? { where: 'sieve', audiences: ['all', 'organisation'], schedule: has('date', 'relational') } : null,
    filters: {
      where: 'sieve',
      when: WHEN.filter((w) => !['words', 'unless'].includes(w) || has('body')),
      then: UNLABELLED.filter((t) => has(NEEDS[t] ?? 'fileinto')),
    },
  }
}

export async function filters(account: Account) {
  const can = (await capabilities(account)).filters
  const { rules, foreign } = await keeper(can.where).list(account)
  const blocking = new Set((blockFilters()[account.id] ?? []).map((f) => f.id))
  return {
    ...can,
    ...(can.where === 'google' && { forwardsTo: await gmailForwardsTo(account) }),
    rules: rules.filter((r) => !blocking.has(r.id)),
    foreign: foreign.filter((r) => !blocking.has(r.id)),
  }
}

export async function saveFilter(account: Account, rule: Pick<Rule, 'when' | 'then'>, id?: string) {
  const can = (await capabilities(account)).filters
  const clean = await cleanRule(account, rule, can)
  await keeper(can.where).save(account, clean, id)
  log.info(id ? 'mailbox: changed a filter' : 'mailbox: added a filter', { account: account.id, where: can.where })
  return filters(account)
}

export async function deleteFilter(account: Account, id: string) {
  const can = (await capabilities(account)).filters
  await keeper(can.where).remove(account, id)
  log.info('mailbox: deleted a filter', { account: account.id, where: can.where })
  return filters(account)
}

function keeper(where: Keeper): Keeping {
  return {
    google: { list: gmailFilters, save: saveGmailFilter, remove: deleteGmailFilter },
    microsoft: { list: graphRules, save: saveGraphRule, remove: deleteGraphRule },
    sieve: keptWhole(
      async (account) => (await sieveState(account)).rules,
      (account, rules) => saveSieve(account, { rules }),
    ),
    dispatch: keptWhole(
      async (account) => localRules()[account.id] ?? [],
      (account, rules) => saveLocalRules({ ...localRules(), [account.id]: rules }),
    ),
  }[where]
}

function keptWhole(read: (account: Account) => Promise<Rule[]>, write: (account: Account, rules: Rule[]) => unknown): Keeping {
  return {
    list: async (account) => ({ rules: await read(account), foreign: [] }),
    async save(account, rule, id) {
      const rules = await read(account)
      const saved = ruleOf(id ?? randomUUID(), rule.when, rule.then)
      await write(account, id ? rules.map((r) => (r.id === id ? saved : r)) : saved.when.senders ? [saved, ...rules] : [...rules, saved])
      return saved.id
    },
    remove: async (account, id) => write(account, (await read(account)).filter((r) => r.id !== id)),
  }
}

const BLOCK_NAME = 'Blocked in Dispatch'
const BLOCK_SIZE: Partial<Record<Keeper, number>> = { google: 50, microsoft: 100 }

export type Made = { id: string; senders: string[] }

export const blockFilters = () => storedSetting<Record<string, Made[]>>('blockFilters') ?? {}

export async function setBlocked(account: Account, senders: string[], made: Made[] = []): Promise<Made[]> {
  const { where } = (await capabilities(account)).filters
  const host = keeper(where)
  const { rules, foreign } = await host.list(account)
  const there = new Set([...rules, ...foreign].map((r) => r.id))
  // Gmail filters can't send mail to Spam (Google refuses the SPAM label in them), so on Gmail it goes to Trash.
  const then = where === 'google' ? { trash: true, read: true } : { spam: true, read: true }
  const size = BLOCK_SIZE[where] ?? senders.length
  const sorted = [...senders].sort()
  const parts = Array.from({ length: sorted.length && Math.ceil(sorted.length / size) }, (_, i) => sorted.slice(i * size, (i + 1) * size))
  const now: (Made | null)[] = []
  try {
    for (const [i, part] of parts.entries()) {
      const before = made[i] && there.has(made[i].id) ? made[i] : null
      if (before && before.senders.join('\n') === part.join('\n')) {
        now.push(before)
        continue
      }
      const id = await host.save(account, { when: { senders: part }, then, name: BLOCK_NAME }, before?.id)
      now.push({ id, senders: part })
    }
    for (const old of made.slice(parts.length)) {
      if (there.has(old.id)) await host.remove(account, old.id)
      now.push(null)
    }
  } catch (error) {
    throw Object.assign((error as Error), { made: [...now, ...made.slice(now.length)].filter(Boolean) })
  }
  log.info('mailbox: set the filters for blocked senders', { account: account.id, where, senders: sorted.length, filters: parts.length })
  return (now.filter(Boolean) as Made[])
}

async function cleanRule(account: Account, rule: Pick<Rule, 'when' | 'then'>, can: FilterCan): Promise<Pick<Rule, 'when' | 'then'>> {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const when = Object.fromEntries(
    can.when.flatMap((k): [string, string | true][] => (k === 'attachment' ? (rule?.when?.attachment ? [[k, true]] : []) : text(rule?.when?.[k]) ? [[k, text(rule.when[k])]] : [])),
  ) as Rule['when']
  const sender = text(rule?.when?.sender).toLowerCase()
  if (sender) {
    if (!isAddress(sender)) throw new Error(t('“{address}” is no address.', { address: sender }))
    delete when.from
    when.sender = sender
  }
  const named = (k: string) => k === 'folder' || k === 'label' || k === 'forward'
  const then = Object.fromEntries(can.then.flatMap((k): [string, string | true][] => (named(k) ? (text(rule?.then?.[k]) ? [[k, text(rule.then[k])]] : []) : rule?.then?.[k] ? [[k, true]] : []))) as Rule['then']
  if (then.forward) {
    then.forward = then.forward.toLowerCase()
    if (!isAddress(then.forward)) throw new Error(t('“{address}” is no address.', { address: then.forward }))
  }
  if (!Object.keys(when).length) throw new Error(t('Say which mail the filter is for.'))
  if (!Object.keys(then).length) throw new Error(t('Say what the filter does with that mail.'))
  if (then.label && then.archive && !then.folder) then.folder = then.label
  if (then.trash) {
    delete then.folder
    delete then.archive
  }
  if (then.folder || then.trash) delete then.label
  if (then.folder) {
    delete then.archive
    await ownFolder(account, then.folder, t('A filter moves mail to a folder of your own.'))
  }
  if (then.label) await ownFolder(account, then.label, t('A filter labels mail with a label of your own.'))
  return { when, then }
}

async function ownFolder(account: Account, path: string, refusal: string) {
  const folder = new Folders(await mailFolders.listFolders(account)).at(path)
  if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: accountName(account), folder: path }))
  if (!filtersMoveInto(folder)) throw new Error(refusal)
}

const ruleOf = (id: string, when: Rule['when'], then: Rule['then']) => ({ id, when, then })

type GmailLabel = { id: string; name: string; type: string; color?: { backgroundColor?: string; textColor?: string } }

const labelCache = expiring<string, GmailLabel[]>(LABELS_TTL)

export const forgetLabels = (accountId: string) => void labelCache.delete(accountId)

export async function labels(account: Account, { fresh = false } = {}): Promise<GmailLabel[]> {
  const known = labelCache.get(account.id)
  if (!fresh && known) return known
  const list = (await gmail(account, 'labels')).labels ?? []
  labelCache.set(account.id, list)
  return list
}

const listGmailFilters = async (account: Account): Promise<GmailFilter[]> => (await gmail(account, 'settings/filters')).filter ?? []

function listed<F extends { id: string }>(list: F[], ruleIn: (filter: F) => Rule | null, described: (filter: F) => string): Listed {
  const rules: Listed['rules'] = []
  const foreign: Listed['foreign'] = []
  for (const filter of list) {
    const rule = ruleIn(filter)
    if (rule) rules.push(rule)
    else foreign.push({ id: filter.id, description: described(filter) })
  }
  return { rules, foreign }
}

const readRule = (id: string, when: Rule['when'], then: Rule['then']) => (Object.keys(when).length && Object.keys(then).length ? ruleOf(id, when, then) : null)

async function gmailFilters(account: Account): Promise<Listed> {
  const list = await listGmailFilters(account)
  const byId = new Map((await labels(account)).map((l) => [l.id, l]))
  return listed(list, (f) => fromGmail(f, byId), (f) => describeGmail(f, byId))
}

type GmailFilter = {
  id: string
  criteria?: { from?: string; to?: string; subject?: string; query?: string; negatedQuery?: string; hasAttachment?: boolean }
  action?: { addLabelIds?: string[]; removeLabelIds?: string[]; forward?: string }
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

async function gmailForwardsTo(account: Account): Promise<string[]> {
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

async function saveGmailFilter(account: Account, { when, then }: NewRule, id?: string | null) {
  const byName = new Map((await labels(account, { fresh: true })).map((l) => [l.name, l]))
  const labelled = then.folder ?? then.label
  const label = labelled && byName.get(labelled)
  if (labelled && !label) throw new Error(t('Gmail has no label “{label}”.', { label: labelled }))
  if (then.forward && !(await gmailForwardsTo(account)).includes(then.forward)) throw new Error(t('Gmail forwards only to addresses confirmed under Forwarding in its settings.'))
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
      addLabelIds: [...(label ? [label.id] : []), ...(then.star ? ['STARRED'] : []), ...(then.trash ? ['TRASH'] : [])],
      removeLabelIds: [...(then.folder || then.archive || then.trash ? ['INBOX'] : []), ...(then.read ? ['UNREAD'] : [])],
      ...(then.forward && { forward: then.forward }),
    },
  }
  // Gmail filters are immutable and Gmail refuses one identical to another: a change keeps the matching filter or makes one, then deletes the old.
  const same = (await listGmailFilters(account)).find((filter) => sameFilter(filter, body))
  const made = same ?? (await gmail(account, 'settings/filters', { method: 'POST', settings: true, body }))
  if (id && id !== made.id) await deleteGmailFilter(account, id)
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

const deleteGmailFilter: Keeping['remove'] = (account, id) => gmail(account, `settings/filters/${encodeURIComponent(id)}`, { method: 'DELETE', settings: true })

async function graphRules(account: Account): Promise<Listed> {
  const list: GraphRule[] = (await graph(account, 'me/mailFolders/inbox/messageRules')).value ?? []
  const folders = await graphFolders(account)
  return listed(list, (r) => filterOfRule(r, folders), (r) => r.displayName || 'A rule made in Outlook')
}

type GraphRule = { id: string; displayName?: string; sequence?: number; conditions?: Record<string, any>; actions?: Record<string, any>; exceptions?: Record<string, unknown>; isEnabled?: boolean }

function filterOfRule({ id, conditions = {}, actions = {}, exceptions, isEnabled }: GraphRule, folders: GraphFolders) {
  const KNOWN: Record<string, 'from' | 'to' | 'subject' | 'words'> = { senderContains: 'from', recipientContains: 'to', subjectContains: 'subject', bodyOrSubjectContains: 'words' }
  const one = (v: unknown) => Array.isArray(v) && v.length === 1
  const excepted = Object.entries(exceptions ?? {}).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))
  if (excepted.some(([k, v]) => k !== 'bodyOrSubjectContains' || !Array.isArray(v))) return null
  if (isEnabled === false) return null
  const when: Rule['when'] = {}
  if (excepted.length) when.unless = (excepted[0][1] as string[]).map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(' ')
  for (const [k, v] of Object.entries(conditions)) {
    if (v == null || (Array.isArray(v) && !v.length)) continue
    if (KNOWN[k] && one(v)) when[KNOWN[k]] = v[0]
    else if (k === 'fromAddresses' && one(v) && v[0]?.emailAddress?.address) when.sender = v[0].emailAddress.address.toLowerCase()
    else if (k === 'hasAttachments' && v === true) when.attachment = true
    else return null
  }
  const then: Rule['then'] = {}
  for (const [k, v] of Object.entries(actions)) {
    if (v == null || v === false || (Array.isArray(v) && !v.length)) continue
    if (k === 'markAsRead') then.read = true
    else if (k === 'delete') then.trash = true
    else if (k === 'stopProcessingRules') continue
    else if (k === 'moveToFolder' && v === folders.archive) then.archive = true
    else if (k === 'moveToFolder' && folders.byId.has(v)) then.folder = folders.byId.get(v)
    else if ((k === 'redirectTo' || k === 'forwardTo') && one(v) && v[0]?.emailAddress?.address && !then.forward) then.forward = v[0].emailAddress.address.toLowerCase()
    else return null
  }
  return readRule(id, when, then)
}

async function saveGraphRule(account: Account, { when, then, name }: NewRule, id?: string | null) {
  const folders = await graphFolders(account)
  const junk = [...folders.builtIn].find(([, name]) => name === 'junkemail')?.[0] ?? null
  const folderId = then.folder ? folders.byPath.get(then.folder.toLowerCase()) : then.archive ? folders.archive : then.spam ? junk : null
  if ((then.folder || then.archive) && !folderId) throw new Error(then.folder ? t('Outlook has no folder “{folder}”.', { folder: then.folder }) : t('Outlook has no Archive folder.'))
  const existing = id ? null : (await graph(account, 'me/mailFolders/inbox/messageRules')).value ?? []
  const body = {
    displayName: name ?? describeFilter({ when, then }, { t, either }),
    isEnabled: true,
    ...(existing && { sequence: Math.max(0, ...existing.map((r: GraphRule) => r.sequence ?? 0)) + 1 }),
    conditions: {
      ...(when.from && { senderContains: [when.from] }),
      ...((when.senders || when.sender) && { fromAddresses: (when.senders ?? [when.sender]).map((address) => ({ emailAddress: { address } })) }),
      ...(when.to && { recipientContains: [when.to] }),
      ...(when.subject && { subjectContains: [when.subject] }),
      ...(when.words && { bodyOrSubjectContains: [when.words] }),
      ...(when.attachment && { hasAttachments: true }),
    },
    ...((when.unless || id) && { exceptions: when.unless ? { bodyOrSubjectContains: tokens(when.unless).map((token) => token.value) } : {} }),
    actions: {
      ...(folderId && { moveToFolder: folderId }),
      ...(then.read && { markAsRead: true }),
      // A mailbox without a Junk folder sends mail that would go there to Deleted Items.
      ...((then.trash || (then.spam && !junk)) && { delete: true }),
      ...(then.forward && { redirectTo: [{ emailAddress: { address: then.forward } }] }),
    },
  }
  if (!id) return (await graph(account, 'me/mailFolders/inbox/messageRules', { method: 'POST', body })).id
  await graph(account, `me/mailFolders/inbox/messageRules/${encodeURIComponent(id)}`, { method: 'PATCH', body })
  return id
}

const deleteGraphRule: Keeping['remove'] = (account, id) => graph(account, `me/mailFolders/inbox/messageRules/${encodeURIComponent(id)}`, { method: 'DELETE' })

type SieveState = { rules: Rule[]; autoReply: AutoReply | null; include?: string | null }

async function sieveState(account: Account): Promise<SieveState> {
  const text = await sieve.script(account, SCRIPT)
  const line = text?.match(/^# dispatch: (.*)$/m)?.[1]
  try {
    return { rules: [], autoReply: null, ...(line && JSON.parse(line)) }
  } catch {
    return { rules: [], autoReply: null }
  }
}

async function saveSieve(account: Account, change: Partial<SieveState>) {
  const state = { ...(await sieveState(account)), ...change }
  const can = await sieve.available(account)
  const addresses = (await identities(account)).map((i) => i.email)
  const paths = { archive: await mailFolders.folderFor(account, 'archive'), trash: await mailFolders.folderFor(account, 'trash'), spam: await mailFolders.folderFor(account, 'spam') }
  await sieve.putActive(account, SCRIPT, (active: string | null) => sieveScript({ ...state, include: active ?? state.include ?? null }, { extensions: can?.extensions ?? [], addresses, paths, domain: domainOf(account.email) }))
}

export async function sieveVacation(account: Account): Promise<AutoReply> {
  return (await sieveState(account)).autoReply ?? { enabled: false, subject: '', text: '', start: null, end: null, audience: 'all' }
}

export const setSieveVacation = (account: Account, reply: AutoReply) => saveSieve(account, { autoReply: reply })

export function sieveScript(
  { rules = [], autoReply = null, include = null }: Partial<SieveState>,
  { extensions, addresses = [], paths = {}, domain = '' }: { extensions: string[]; addresses?: string[]; paths?: { archive?: string | null; trash?: string | null; spam?: string | null }; domain?: string },
) {
  const needs: Set<string> = new Set()
  const blocks: string[] = []
  const reply = autoReply?.enabled && autoReply.text.trim() ? autoReply : null
  if (reply) {
    needs.add('vacation')
    const tests = []
    if (reply.start || reply.end) needs.add('date').add('relational')
    if (reply.start) tests.push(`currentdate :value "ge" "date" ${sieve.quote(reply.start)}`)
    if (reply.end) tests.push(`currentdate :value "le" "date" ${sieve.quote(reply.end)}`)
    if (reply.audience === 'organisation' && domain) tests.push(`address :domain :is "from" ${sieve.quote(domain)}`)
    const vacation = [`vacation :days ${REPLY_DAYS}`, ...(reply.subject ? [`:subject ${sieve.quote(reply.subject)}`] : []), ...(addresses.length ? [`:addresses [${addresses.map(sieve.quote).join(', ')}]`] : []), sieve.quote(reply.text)].join(' ')
    blocks.push(tests.length ? `if allof (${tests.join(', ')}) {\n  ${vacation};\n}` : `${vacation};`)
  }
  const marks = []
  const moves = []
  for (const { when, then } of rules) {
    const tests = [
      when.from && `header :contains "from" ${sieve.quote(when.from)}`,
      // Sieve's default comparator is case-insensitive.
      when.sender && `address :all :is "from" ${sieve.quote(when.sender)}`,
      when.senders && `address :all :is "from" [${when.senders.map(sieve.quote).join(', ')}]`,
      when.to && `header :contains ["to", "cc"] ${sieve.quote(when.to)}`,
      when.subject && `header :contains "subject" ${sieve.quote(when.subject)}`,
      ...(when.words ? (needs.add('body'), tokens(when.words).map(({ negated, key, value, raw }) => {
        const text = sieve.quote(key ? raw.replace(/^-/, '') : value)
        return `${negated ? 'not ' : ''}anyof (header :contains "subject" ${text}, body :text :contains ${text})`
      })) : []),
      when.unless && (needs.add('body'), `not anyof (${tokens(when.unless).flatMap(({ value }) => [`header :contains "subject" ${sieve.quote(value)}`, `body :text :contains ${sieve.quote(value)}`]).join(', ')})`),
      when.attachment && `header :contains "content-type" "${ATTACHED}"`,
    ].filter(Boolean)
    const flags = [then.read && '\\\\Seen', then.star && '\\\\Flagged'].filter(Boolean)
    const to = then.spam ? (paths.spam ?? paths.trash) : then.trash ? paths.trash : then.folder ?? (then.archive ? paths.archive : null)
    if ((then.trash || then.archive || then.spam) && !to) throw new Error(then.archive ? t('There is no Archive folder to move mail to.') : t('There is no Trash folder to move mail to.'))
    const test = `allof (${tests.join(', ')})`
    if (flags.length) {
      needs.add('imap4flags')
      marks.push(`if ${test} {\n  addflag "${flags.join(' ')}";\n}`)
    }
    if (then.forward) {
      needs.add('copy')
      marks.push(`if ${test} {\n  redirect :copy ${sieve.quote(then.forward)};\n}`)
    }
    if (to) {
      needs.add('fileinto')
      moves.push(`${moves.length ? 'elsif' : 'if'} ${test} {\n  fileinto ${sieve.quote(to)};\n}`)
    }
  }
  blocks.push(...marks, ...(moves.length ? [moves.join(' ')] : []))
  if (include) {
    needs.add('include')
    blocks.push(`include :personal ${sieve.quote(include)};`)
  }
  const missing = [...needs].filter((n) => !extensions.includes(n))
  if (missing.length) throw new Error(t('The mail server’s Sieve lacks {extensions}.', { extensions: missing.join(', ') }))
  return [
    '# Dispatch’s filters and auto-reply, which Dispatch writes whole from the line below: changes made here go when it next saves.',
    `# dispatch: ${JSON.stringify({ rules, autoReply, include })}`,
    ...(needs.size ? [`require [${[...needs].map(sieve.quote).join(', ')}];`] : []),
    ...blocks,
    '',
  ].join('\n')
}

export function forget(accountId: string) {
  labelCache.delete(accountId)
  forgetGraphFolders(accountId)
  sieve.forget(accountId)
}
onForget(forget)
onSignedInAgain(forget)
