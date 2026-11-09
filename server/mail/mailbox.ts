import { randomUUID } from 'node:crypto'
import { domainOf, isAddress, organisationOf } from '../text/addresses.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import { localRules, saveLocalRules } from './rules.ts'
import { settings, updateSettings } from '../settings.ts'
import { gmail, graph } from '../accounts/apis.ts'
import { forgetGraphFolders, graphFolders, type GraphFolders } from './graphmail.ts'
import { htmlToMarkdown, htmlToText } from '../text/html.ts'
import { identities } from './identities.ts'
import * as log from '../log.ts'
import * as sieve from './sieve.ts'
import { providerOf } from './providers.ts'
import { t } from '../text/words.ts'
import { foldKey } from './foldernames.ts'
import type { Audience, AutoReply, AutoReplyState, Filter, Filters, FilterThen, FilterWhen, Keeper } from '../api/mail.js'
import type { Account } from '../accounts/accounts.ts'
import { markdownToHtml } from './markdown.ts'
import * as mailFolders from './folders.ts'

/*
 * Mailbox settings stored with the account's mail on the host, so they work while Dispatch is closed and in every other app:
 * - the auto-reply and the filters that sort new mail: in Gmail's settings, in Outlook's (via Microsoft Graph), or in a
 *   Sieve script on hosts that accept one. On a host without Sieve, Dispatch stores the filters and runs them itself (rules.ts).
 * - folder colors: Gmail's label colors (which Gmail shows too); elsewhere, where folders have none, stored in Dispatch.
 *
 * An auto-reply is { enabled, subject, text, start, end, audience }: `text` is Markdown, as the composer writes it;
 * `start` and `end` are days (YYYY-MM-DD) or null, active from the start of the first day to the end of the last;
 * `audience` is 'all', 'contacts' or 'organisation' (the account's own domain).
 * A filter is { id, when: { from, sender, to, subject, words, attachment }, then: { folder, archive, read, star, trash } }:
 * it applies to mail matching all of `when` (`to` also matches Cc, `words` the subject and text), and `folder` is the path
 * of the folder it moves mail to, out of the inbox. `from` is part of the sender's name or address (people type a domain
 * or a name); `sender` is exactly one address, which every host can match; `senders` is several, used by the shared
 * filters for blocked senders (setBlocked, block.ts).
 */

/** A filter as stored on the host: the user's, or the blocked-senders filter, which sends mail to `spam` and is named BLOCK_NAME where hosts name filters. */
export type Rule = Filter & { when: { senders?: string[] }; then: { spam?: boolean }; name?: string }

export type ReplyCan = Omit<NonNullable<AutoReplyState>, 'value' | 'where'> & { where: Exclude<Keeper, 'dispatch'> }

export type FilterCan = Omit<Filters, 'rules' | 'foreign'>

export type Listed = { rules: Rule[]; foreign: { id: string; description: string }[] }

export type NewRule = Omit<Rule, 'id'>

export type Keeping = { list: (account: Account) => Promise<Listed>; save: (account: Account, rule: NewRule, id?: string | null) => Promise<string>; remove: (account: Account, id: string) => Promise<unknown> }

const WHEN: (keyof FilterWhen)[] = ['from', 'to', 'subject', 'words', 'attachment']
const THEN: (keyof FilterThen)[] = ['folder', 'archive', 'read', 'star', 'trash']
const LABELS_TTL = 10 * 60_000
const SCRIPT = 'dispatch'
// Gmail's auto-reply answers each sender at most once in four days; the Sieve auto-reply matches that.
const REPLY_DAYS = 4

/**
 * What the account's host supports for auto-replies and filters, and where they live: 'google', 'microsoft', 'sieve',
 * or 'dispatch' for filters on other hosts; no `autoReply` where the host has none.
 */
export async function capabilities(account: Account): Promise<{ autoReply: ReplyCan | null; filters: FilterCan }> {
  const { keeper } = providerOf(account)
  if (keeper === 'dispatch') return { autoReply: null, filters: { where: 'dispatch', when: WHEN, then: THEN } }
  if (keeper !== 'sieve') {
    const { where, audiences, stars } = keeper
    return {
      autoReply: { where, audiences: audiences.filter((a) => a !== 'organisation' || organisationOf(account.email)), schedule: true },
      filters: { where, when: WHEN, then: THEN.filter((t) => t !== 'star' || stars) },
    }
  }
  const found = await sieve.available(account)
  if (!found) return { autoReply: null, filters: { where: 'dispatch', when: WHEN, then: THEN } }
  const has = (...names: string[]) => names.every((n) => found.extensions.includes(n))
  return {
    autoReply: has('vacation') ? { where: 'sieve', audiences: ['all', 'organisation'], schedule: has('date', 'relational') } : null,
    filters: {
      where: 'sieve',
      when: WHEN.filter((w) => w !== 'words' || has('body')),
      then: THEN.filter((t) => (['read', 'star'].includes(t) ? has('imap4flags') : has('fileinto'))),
    },
  }
}

// ——— Auto-reply ———

/** The account's auto-reply from its host plus the host's capabilities ({ ...capabilities.autoReply, value }), or null. */
export async function autoReply(account: Account): Promise<AutoReplyState> {
  const can = (await capabilities(account)).autoReply
  if (!can) return null
  const value = await { google: gmailVacation, microsoft: graphReplies, sieve: sieveVacation }[can.where](account)
  return { ...can, value }
}

/** Sets the account's auto-reply and returns it as the host now has it. */
export async function setAutoReply(account: Account, value: Partial<AutoReply> | null | undefined) {
  const can = (await capabilities(account)).autoReply
  if (!can) throw new Error(t('{account}’s host has no auto-reply Dispatch can set; its website may have one.', { account: account.email }))
  const reply = cleanReply(value, can)
  await { google: setGmailVacation, microsoft: setGraphReplies, sieve: setSieveVacation }[can.where](account, reply)
  log.info('mailbox: set the auto-reply', { account: account.id, where: can.where, enabled: reply.enabled })
  return autoReply(account)
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

function cleanReply(value: Partial<AutoReply> | null | undefined, can: ReplyCan): AutoReply {
  const day = (d: unknown) => (typeof d === 'string' && DAY.test(d) ? d : null)
  const reply = {
    enabled: Boolean(value?.enabled),
    subject: String(value?.subject ?? '').trim(),
    text: String(value?.text ?? ''),
    start: can.schedule ? day(value?.start) : null,
    end: can.schedule ? day(value?.end) : null,
    audience: value?.audience && can.audiences.includes(value.audience) ? value.audience : ('all' as Audience),
  }
  if (reply.enabled && !reply.text.trim()) throw new Error(t('Write what the auto-reply says.'))
  if (reply.start && reply.end && reply.end < reply.start) throw new Error(t('The auto-reply ends before it starts.'))
  return reply
}

/** The start of a day and the start of the next day, in local time. */
const dayStart = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const dayAfter = (day: string) => new Date(dayStart(day).getTime() + 36 * 3600_000).setHours(0, 0, 0, 0)
const dayOf = (time: number) => {
  const d = new Date(time)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function gmailVacation(account: Account): Promise<AutoReply> {
  const v = await gmail(account, 'settings/vacation')
  return {
    enabled: Boolean(v.enableAutoReply),
    subject: v.responseSubject ?? '',
    text: v.responseBodyPlainText || htmlToMarkdown(v.responseBodyHtml ?? ''),
    start: v.startTime ? dayOf(Number(v.startTime)) : null,
    end: v.endTime ? dayOf(Number(v.endTime) - 1) : null,
    audience: v.restrictToDomain ? 'organisation' : v.restrictToContacts ? 'contacts' : 'all',
  }
}

async function setGmailVacation(account: Account, reply: AutoReply) {
  const html = markdownToHtml(reply.text)
  await gmail(account, 'settings/vacation', {
    method: 'PUT',
    settings: true,
    body: {
      enableAutoReply: reply.enabled,
      responseSubject: reply.subject,
      responseBodyHtml: html,
      responseBodyPlainText: htmlToText(html),
      restrictToContacts: reply.audience === 'contacts',
      restrictToDomain: reply.audience === 'organisation',
      ...(reply.start && { startTime: String(dayStart(reply.start).getTime()) }),
      ...(reply.end && { endTime: String(dayAfter(reply.end)) }),
    },
  })
}

const GRAPH_AUDIENCE: Record<Audience, string> = { all: 'all', contacts: 'contactsOnly', organisation: 'none' }

async function graphReplies(account: Account): Promise<AutoReply> {
  const r = await graph(account, 'me/mailboxSettings/automaticRepliesSetting')
  const time = (t: { dateTime?: string; timeZone?: string } | undefined) => (t?.dateTime ? new Date(`${t.dateTime.replace(/\.\d+$/, '')}${t.timeZone === 'UTC' ? 'Z' : ''}`).getTime() : null)
  const scheduled = r.status?.toLowerCase() === 'scheduled'
  const start = scheduled ? time(r.scheduledStartDateTime) : null
  const end = scheduled ? time(r.scheduledEndDateTime) : null
  return {
    enabled: r.status?.toLowerCase() !== 'disabled',
    subject: '',
    text: htmlToMarkdown(r.externalReplyMessage || r.internalReplyMessage || ''),
    start: start ? dayOf(start) : null,
    end: end ? dayOf(end - 1) : null,
    audience: (Object.keys(GRAPH_AUDIENCE) as Audience[]).find((k) => GRAPH_AUDIENCE[k] === r.externalAudience) ?? 'all',
  }
}

async function setGraphReplies(account: Account, reply: AutoReply) {
  const html = markdownToHtml(reply.text)
  const utc = (time: number) => ({ dateTime: new Date(time).toISOString().replace(/Z$/, ''), timeZone: 'UTC' })
  // Outlook schedules a reply between two times, never with only one bound: an open end is set a year ahead.
  const scheduled = reply.enabled && (reply.start || reply.end)
  const start = reply.start ? dayStart(reply.start).getTime() : Date.now()
  const end = reply.end ? dayAfter(reply.end) : start + 365 * 24 * 3600_000
  await graph(account, 'me/mailboxSettings', {
    method: 'PATCH',
    body: {
      automaticRepliesSetting: {
        status: !reply.enabled ? 'disabled' : scheduled ? 'scheduled' : 'alwaysEnabled',
        externalAudience: GRAPH_AUDIENCE[reply.audience],
        internalReplyMessage: html,
        externalReplyMessage: html,
        ...(scheduled && { scheduledStartDateTime: utc(start), scheduledEndDateTime: utc(end) }),
      },
    },
  })
}

// ——— Filters ———

/**
 * The account's filters from its host plus its capabilities: { where, when, then, rules, foreign }. `foreign` are
 * filters made elsewhere that Dispatch can't represent, [{ id, description }]; they can only be deleted.
 */
export async function filters(account: Account) {
  const can = (await capabilities(account)).filters
  const { rules, foreign } = await keeper(can.where).list(account)
  // The shared blocked-sender filters are managed by blocking and shown as the list of blocked people (block.ts).
  const blocking = new Set((settings().blockFilters?.[account.id] ?? []).map((f: { id: string }) => f.id))
  return { ...can, rules: rules.filter((r) => !blocking.has(r.id)), foreign: foreign.filter((r) => !blocking.has(r.id)) }
}

/** Adds a filter, or with `id` replaces that one; returns the filters as the host now has them. */
export async function saveFilter(account: Account, rule: Pick<Rule, 'when' | 'then'>, id?: string) {
  const can = (await capabilities(account)).filters
  const clean = await cleanRule(account, rule, can)
  await keeper(can.where).save(account, clean, id)
  log.info(id ? 'mailbox: changed a filter' : 'mailbox: added a filter', { account: account.id, where: can.where })
  return filters(account)
}

/** Deletes a filter (Dispatch's or foreign); returns the filters as the host now has them. */
export async function deleteFilter(account: Account, id: string) {
  const can = (await capabilities(account)).filters
  await keeper(can.where).remove(account, id)
  log.info('mailbox: deleted a filter', { account: account.id, where: can.where })
  return filters(account)
}

/** Storage backend for filters: how the host lists them, saves one (returning its ID) and deletes one. */
function keeper(where: Keeper): Keeping {
  return {
    google: { list: gmailFilters, save: saveGmailFilter, remove: deleteGmailFilter },
    microsoft: { list: graphRules, save: saveGraphRule, remove: deleteGraphRule },
    sieve: { list: sieveRules, save: saveSieveRule, remove: deleteSieveRule },
    dispatch: { list: dispatchRules, save: saveDispatchRule, remove: deleteDispatchRule },
  }[where]
}

// Name of the Outlook rule shared by blocked senders; other hosts' filters have no names.
const BLOCK_NAME = 'Blocked in Dispatch'
// Maximum addresses per filter where the host limits filter length (Gmail's criteria, Outlook's rule conditions);
// beyond that another filter holds the rest.
const BLOCK_SIZE: Partial<Record<Keeper, number>> = { google: 50, microsoft: 100 }

/** A shared blocked-senders filter and the senders it holds. */
export type Made = { id: string; senders: string[] }

/**
 * Makes the shared blocked-sender filters hold `senders`, sending their mail to Spam marked read; one filter where the
 * host accepts all addresses. `made` is [{ id, senders }] from earlier calls: a filter that already holds the right
 * senders is left alone, one deleted on the host is recreated, and none remain once nobody is blocked. A failure carries
 * the `made` state reached by then.
 */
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

/** The filter list with `saved` included, blocked-sender filters first so their mail goes to Trash whatever other filters say. */
const withRule = (list: Rule[], saved: Rule) => (saved.when.senders ? [saved, ...list] : [...list, saved])

async function cleanRule(account: Account, rule: Pick<Rule, 'when' | 'then'>, can: FilterCan): Promise<Pick<Rule, 'when' | 'then'>> {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const when = Object.fromEntries(
    can.when.flatMap((k): [string, string | true][] => (k === 'attachment' ? (rule?.when?.attachment ? [[k, true]] : []) : text(rule?.when?.[k]) ? [[k, text(rule.when[k])]] : [])),
  ) as Rule['when']
  const sender = text(rule?.when?.sender).toLowerCase()
  if (sender) {
    if (!isAddress(sender)) throw new Error(t('“{address}” is no address.', { address: sender }))
    // A full address is more specific than a partial `from`, so it takes precedence.
    delete when.from
    when.sender = sender
  }
  const then = Object.fromEntries(can.then.flatMap((k): [string, string | true][] => (k === 'folder' ? (text(rule?.then?.folder) ? [[k, text(rule.then.folder)]] : []) : rule?.then?.[k] ? [[k, true]] : []))) as Rule['then']
  if (!Object.keys(when).length) throw new Error(t('Say which mail the filter is for.'))
  if (!Object.keys(then).length) throw new Error(t('Say what the filter does with that mail.'))
  // Only one destination: deleting beats a folder, a folder beats archiving.
  if (then.trash) {
    delete then.folder
    delete then.archive
  }
  if (then.folder) {
    delete then.archive
    const folder = (await mailFolders.folders(account)).find((f) => f.path === then.folder)
    if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: then.folder }))
    if (['inbox', 'drafts', 'sent', 'trash', 'spam', 'all', 'starred'].includes(folder.role ?? '')) throw new Error(t('A filter moves mail to a folder of your own, Archive or Trash.'))
  }
  return { when, then }
}

/** A filter created by Dispatch as the UI sees it: an ID and the parts the host stores. */
const ruleOf = (id: string, when: Rule['when'], then: Rule['then']) => ({ id, when, then })

// Gmail: criteria plus labels to add or remove. A folder is a label; moving to it removes the Inbox label.

export type GmailLabel = { id: string; name: string; type: string; color?: { backgroundColor?: string; textColor?: string } }

const labelCache: Map<string, { labels: GmailLabel[]; at: number }> = new Map() // account id → { labels, at }

/** Gmail's labels ([{ id, name, type, color }]), cached for a few minutes. */
async function labels(account: Account, { fresh = false } = {}): Promise<GmailLabel[]> {
  const known = labelCache.get(account.id)
  if (!fresh && known && known.at > Date.now() - LABELS_TTL) return known.labels
  const list = (await gmail(account, 'labels')).labels ?? []
  labelCache.set(account.id, { labels: list, at: Date.now() })
  return list
}

const listGmailFilters = async (account: Account): Promise<GmailFilter[]> => (await gmail(account, 'settings/filters')).filter ?? []

async function gmailFilters(account: Account): Promise<Listed> {
  const list = await listGmailFilters(account)
  const byId = new Map((await labels(account)).map((l) => [l.id, l]))
  const rules: Listed['rules'] = []
  const foreign: Listed['foreign'] = []
  for (const f of list) {
    const rule = fromGmail(f, byId)
    if (rule) rules.push(rule)
    else foreign.push({ id: f.id, description: describeGmail(f, byId) })
  }
  return { rules, foreign }
}

export type GmailFilter = { id: string; criteria?: { from?: string; to?: string; subject?: string; query?: string; hasAttachment?: boolean }; action?: { addLabelIds?: string[]; removeLabelIds?: string[]; forward?: string } }

/** A Gmail filter converted to Dispatch's shape, or null if it does something Dispatch filters can't. */
function fromGmail({ id, criteria = {}, action = {} }: GmailFilter, byId: Map<string, GmailLabel>) {
  // A complete address in `from` is matched as the sender's address, like `sender`, and reads back as `from`.
  const KNOWN = ['from', 'to', 'subject', 'query', 'hasAttachment']
  if (Object.keys(criteria).some((k) => !KNOWN.includes(k)) || action.forward) return null
  const when = {
    ...(criteria.from && { from: criteria.from }),
    ...(criteria.to && { to: criteria.to }),
    ...(criteria.subject && { subject: criteria.subject }),
    ...(criteria.query && { words: criteria.query }),
    ...(criteria.hasAttachment && { attachment: true }),
  }
  const add = action.addLabelIds ?? []
  const remove = action.removeLabelIds ?? []
  const own = add.filter((l) => byId.get(l)?.type === 'user')
  const system = add.filter((l) => byId.get(l)?.type !== 'user')
  if (own.length > 1 || system.some((l) => !['STARRED', 'TRASH'].includes(l)) || remove.some((l) => !['INBOX', 'UNREAD'].includes(l))) return null
  // A label added while the mail stays in the inbox isn't a destination folder.
  if (own.length && !remove.includes('INBOX')) return null
  const then = {
    ...(own.length && { folder: (byId.get(own[0]) as GmailLabel).name }),
    ...(!own.length && remove.includes('INBOX') && { archive: true }),
    ...(remove.includes('UNREAD') && { read: true }),
    ...(system.includes('STARRED') && { star: true }),
    ...(system.includes('TRASH') && { trash: true }),
  }
  if (!Object.keys(when).length || !Object.keys(then).length) return null
  return ruleOf(id, when, then)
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
  const label = then.folder && byName.get(then.folder)
  if (then.folder && !label) throw new Error(t('Gmail has no label “{label}”.', { label: then.folder }))
  const body = {
    criteria: {
      // Gmail's `from` is a search expression: several senders are OR-ed.
      ...((when.senders || when.sender || when.from) && { from: when.senders?.join(' OR ') ?? when.sender ?? when.from }),
      ...(when.to && { to: when.to }),
      ...(when.subject && { subject: when.subject }),
      ...(when.words && { query: when.words }),
      ...(when.attachment && { hasAttachment: true }),
    },
    action: {
      addLabelIds: [...(label ? [label.id] : []), ...(then.star ? ['STARRED'] : []), ...(then.trash ? ['TRASH'] : [])],
      removeLabelIds: [...(then.folder || then.archive || then.trash ? ['INBOX'] : []), ...(then.read ? ['UNREAD'] : [])],
    },
  }
  // Gmail filters are immutable, and Gmail refuses to make one the same as another: a change keeps the filter like it,
  // or makes it, and then deletes the old one.
  const same = (await listGmailFilters(account)).find((filter) => sameFilter(filter, body))
  const made = same ?? (await gmail(account, 'settings/filters', { method: 'POST', settings: true, body }))
  if (id && id !== made.id) await deleteGmailFilter(account, id)
  return made.id
}

/** Whether two Gmail filters do the same, as Gmail gives them back: labels in its own order, and no Inbox to leave for mail it trashes. */
function sameFilter(one: Omit<GmailFilter, 'id'>, other: Omit<GmailFilter, 'id'>) {
  const key = ({ criteria = {}, action = {} }: Omit<GmailFilter, 'id'>) => {
    const add = [...(action.addLabelIds ?? [])].sort()
    const remove = (action.removeLabelIds ?? []).filter((l) => !(l === 'INBOX' && add.includes('TRASH'))).sort()
    return JSON.stringify([Object.entries(criteria).sort(), add, remove, action.forward ?? null])
  }
  return key(one) === key(other)
}

const deleteGmailFilter: Keeping['remove'] = (account, id) => gmail(account, `settings/filters/${encodeURIComponent(id)}`, { method: 'DELETE', settings: true })

// Microsoft: inbox rules with conditions and actions; folders are referenced by Graph IDs.

async function graphRules(account: Account): Promise<Listed> {
  const list: GraphRule[] = (await graph(account, 'me/mailFolders/inbox/messageRules')).value ?? []
  const folders = await graphFolders(account)
  const rules: Listed['rules'] = []
  const foreign: Listed['foreign'] = []
  for (const r of list) {
    const rule = fromGraph(r, folders)
    if (rule) rules.push(rule)
    else foreign.push({ id: r.id, description: r.displayName || 'A rule made in Outlook' })
  }
  return { rules, foreign }
}

/** An Outlook rule as Graph returns it; its condition and action values have many different shapes. */
export type GraphRule = { id: string; displayName?: string; sequence?: number; conditions?: Record<string, any>; actions?: Record<string, any>; exceptions?: Record<string, unknown>; isEnabled?: boolean }

function fromGraph({ id, conditions = {}, actions = {}, exceptions, isEnabled }: GraphRule, folders: GraphFolders) {
  const KNOWN: Record<string, 'from' | 'to' | 'subject' | 'words'> = { senderContains: 'from', recipientContains: 'to', subjectContains: 'subject', bodyOrSubjectContains: 'words' }
  const one = (v: unknown) => Array.isArray(v) && v.length === 1
  if (exceptions && Object.values(exceptions).some((v) => v != null && !(Array.isArray(v) && !v.length))) return null
  if (isEnabled === false) return null
  const when: Rule['when'] = {}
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
    else return null
  }
  if (!Object.keys(when).length || !Object.keys(then).length) return null
  return ruleOf(id, when, then)
}

async function saveGraphRule(account: Account, { when, then, name }: NewRule, id?: string | null) {
  const folders = await graphFolders(account)
  const junk = [...folders.builtIn].find(([, name]) => name === 'junkemail')?.[0] ?? null
  const folderId = then.folder ? folders.byPath.get(then.folder.toLowerCase()) : then.archive ? folders.archive : then.spam ? junk : null
  if ((then.folder || then.archive) && !folderId) throw new Error(then.folder ? t('Outlook has no folder “{folder}”.', { folder: then.folder }) : t('Outlook has no Archive folder.'))
  const existing = id ? null : (await graph(account, 'me/mailFolders/inbox/messageRules')).value ?? []
  const body = {
    displayName: name ?? describe({ when, then }),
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
    actions: {
      ...(folderId && { moveToFolder: folderId }),
      ...(then.read && { markAsRead: true }),
      // A mailbox without a Junk folder sends mail that would go there to Deleted Items.
      ...((then.trash || (then.spam && !junk)) && { delete: true }),
    },
  }
  if (!id) return (await graph(account, 'me/mailFolders/inbox/messageRules', { method: 'POST', body })).id
  await graph(account, `me/mailFolders/inbox/messageRules/${encodeURIComponent(id)}`, { method: 'PATCH', body })
  return id
}

const deleteGraphRule: Keeping['remove'] = (account, id) => graph(account, `me/mailFolders/inbox/messageRules/${encodeURIComponent(id)}`, { method: 'DELETE' })

/** A filter described in words, used as the rule name in Outlook's list. */
export function describe({ when, then }: Pick<Rule, 'when' | 'then'>) {
  const which = [
    when.from && `from ${when.from}`,
    when.sender && `from ${when.sender}`,
    when.senders && `from ${when.senders.join(', ')}`,
    when.to && `to ${when.to}`,
    when.subject && `subject “${when.subject}”`,
    when.words && `with “${when.words}”`,
    when.attachment && 'with attachments',
  ].filter(Boolean)
  const does = [
    then.folder && `move to ${then.folder}`,
    then.archive && 'archive',
    then.trash && 'delete',
    then.spam && 'move to Junk',
    then.read && 'mark read',
    then.star && 'star',
  ].filter(Boolean)
  return `Mail ${which.join(', ')}: ${does.join(', ')}`
}

// Sieve: one Dispatch script holding the filters and the auto-reply, regenerated whole from what Dispatch stores in it.
// A script that was active before keeps running: Dispatch's script includes it.

type SieveState = { rules: Rule[]; autoReply: AutoReply | null; include?: string | null }

/** What Dispatch's script holds, { rules, autoReply, include }, read back from the line where it is stored. */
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

async function sieveRules(account: Account): Promise<Listed> {
  return { rules: (await sieveState(account)).rules, foreign: [] }
}

async function saveSieveRule(account: Account, rule: NewRule, id?: string | null) {
  const { rules } = await sieveState(account)
  const saved = ruleOf(id ?? randomUUID(), rule.when, rule.then)
  await saveSieve(account, { rules: id ? rules.map((r) => (r.id === id ? saved : r)) : withRule(rules, saved) })
  return saved.id
}

async function deleteSieveRule(account: Account, id: string) {
  const { rules } = await sieveState(account)
  await saveSieve(account, { rules: rules.filter((r) => r.id !== id) })
}

async function sieveVacation(account: Account): Promise<AutoReply> {
  return (await sieveState(account)).autoReply ?? { enabled: false, subject: '', text: '', start: null, end: null, audience: 'all' }
}

const setSieveVacation = (account: Account, reply: AutoReply) => saveSieve(account, { autoReply: reply })

/** Quotes a string for Sieve. */
const str = (text: unknown) => `"${String(text).replace(/[\\"]/g, '\\$&')}"`

/**
 * The text of Dispatch's Sieve script: the auto-reply, then the filters in order, then the previously active script.
 * `paths` are the account's Archive, Trash and Spam folders; `addresses` are the addresses it receives mail as, which
 * the auto-reply answers.
 */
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
    if (reply.start) tests.push(`currentdate :value "ge" "date" ${str(reply.start)}`)
    if (reply.end) tests.push(`currentdate :value "le" "date" ${str(reply.end)}`)
    if (reply.audience === 'organisation' && domain) tests.push(`address :domain :is "from" ${str(domain)}`)
    const vacation = [`vacation :days ${REPLY_DAYS}`, ...(reply.subject ? [`:subject ${str(reply.subject)}`] : []), ...(addresses.length ? [`:addresses [${addresses.map(str).join(', ')}]`] : []), str(reply.text)].join(' ')
    blocks.push(tests.length ? `if allof (${tests.join(', ')}) {\n  ${vacation};\n}` : `${vacation};`)
  }
  // Mirrors rules.ts: every matching filter applies its marks, and the first filter that moves the mail moves it, once.
  // So the marks come first and the moves form one if … elsif chain; otherwise fileinto would file the mail in the folder
  // of every matching filter. The previously active script is included after it and runs on all mail.
  const marks = []
  const moves = []
  for (const { when, then } of rules) {
    const tests = [
      // Match the whole From header, not just the address, so part of the sender's name matches too (as in Dispatch's own filters and Gmail's).
      when.from && `header :contains "from" ${str(when.from)}`,
      // The whole address, case-insensitively, which is Sieve's default comparator behaviour.
      when.sender && `address :all :is "from" ${str(when.sender)}`,
      when.senders && `address :all :is "from" [${when.senders.map(str).join(', ')}]`,
      when.to && `header :contains ["to", "cc"] ${str(when.to)}`,
      when.subject && `header :contains "subject" ${str(when.subject)}`,
      when.words && (needs.add('body'), `anyof (header :contains "subject" ${str(when.words)}, body :text :contains ${str(when.words)})`),
      when.attachment && `header :contains "content-type" "multipart/mixed"`,
    ].filter(Boolean)
    const flags = [then.read && '\\\\Seen', then.star && '\\\\Flagged'].filter(Boolean)
    // Without a Spam folder, mail that would go there goes to Trash.
    const to = then.spam ? (paths.spam ?? paths.trash) : then.trash ? paths.trash : then.folder ?? (then.archive ? paths.archive : null)
    if ((then.trash || then.archive || then.spam) && !to) throw new Error(then.archive ? t('There is no Archive folder to move mail to.') : t('There is no Trash folder to move mail to.'))
    const test = `allof (${tests.join(', ')})`
    if (flags.length) {
      needs.add('imap4flags')
      marks.push(`if ${test} {\n  addflag "${flags.join(' ')}";\n}`)
    }
    if (to) {
      needs.add('fileinto')
      moves.push(`${moves.length ? 'elsif' : 'if'} ${test} {\n  fileinto ${str(to)};\n}`)
    }
  }
  blocks.push(...marks, ...(moves.length ? [moves.join(' ')] : []))
  if (include) {
    needs.add('include')
    blocks.push(`include :personal ${str(include)};`)
  }
  const missing = [...needs].filter((n) => !extensions.includes(n))
  if (missing.length) throw new Error(t('The mail server’s Sieve lacks {extensions}.', { extensions: missing.join(', ') }))
  return [
    '# Dispatch’s filters and auto-reply, which Dispatch writes whole from the line below: changes made here go when it next saves.',
    `# dispatch: ${JSON.stringify({ rules, autoReply, include })}`,
    ...(needs.size ? [`require [${[...needs].map(str).join(', ')}];`] : []),
    ...blocks,
    '',
  ].join('\n')
}

// Dispatch: stored in rules.json and run on new mail by rules.ts.

async function dispatchRules(account: Account): Promise<Listed> {
  return { rules: localRules()[account.id] ?? [], foreign: [] }
}

async function saveDispatchRule(account: Account, rule: NewRule, id?: string | null) {
  const all = localRules()
  const list = all[account.id] ?? []
  const saved = ruleOf(id ?? randomUUID(), rule.when, rule.then)
  saveLocalRules({ ...all, [account.id]: id ? list.map((r) => (r.id === id ? saved : r)) : withRule(list, saved) })
  return saved.id
}

async function deleteDispatchRule(account: Account, id: string) {
  const all = localRules()
  saveLocalRules({ ...all, [account.id]: (all[account.id] ?? []).filter((r) => r.id !== id) })
}

// ——— Folder colors ———

// The colors a folder can have, chosen from those Gmail accepts for labels, each with the text color Gmail shows on it.
export const FOLDER_COLORS = [
  { color: '#fb4c2f', text: '#ffffff' },
  { color: '#ffad47', text: '#ffffff' },
  { color: '#fad165', text: '#000000' },
  { color: '#16a766', text: '#ffffff' },
  { color: '#2da2bb', text: '#ffffff' },
  { color: '#4a86e8', text: '#ffffff' },
  { color: '#a479e2', text: '#ffffff' },
  { color: '#f691b3', text: '#ffffff' },
  { color: '#999999', text: '#ffffff' },
]

/** The account's folder colors by path: Gmail's label colors, otherwise those set in Dispatch. */
export async function folderColors(account: Account): Promise<Record<string, string>> {
  if (providerOf(account).labels) {
    try {
      return Object.fromEntries((await labels(account)).flatMap((l) => (l.type === 'user' && l.color?.backgroundColor ? [[l.name, l.color.backgroundColor]] : [])))
    } catch (error) {
      log.failing(`labels ${account.id}`, 'mailbox: could not read Gmail’s labels', { account: account.id, error })
      return {}
    }
  }
  return settings().folderColors?.[account.id] ?? {}
}

/** `color` if it is one of FOLDER_COLORS, or null for none; throws otherwise. */
export function folderColor(color: unknown) {
  if (color !== null && !FOLDER_COLORS.some((c) => c.color === color)) throw new Error(t('That is not one of the colors a folder can have.'))
  return (color as string | null)
}

/** Sets a folder's color (one of FOLDER_COLORS, or null for none): in Gmail for a label, otherwise in Dispatch. */
export async function setFolderColor(account: Account, path: string, color: string | null) {
  const choice = FOLDER_COLORS.find((c) => c.color === folderColor(color))
  if (providerOf(account).labels) {
    const label = (await labels(account, { fresh: true })).find((l) => l.name === path && l.type === 'user')
    if (!label) throw new Error(t('Only labels of your own have colors in Gmail.'))
    await gmail(account, `labels/${encodeURIComponent(label.id)}`, { method: 'PATCH', body: { color: choice ? { backgroundColor: choice.color, textColor: choice.text } : null } })
    labelCache.delete(account.id)
  } else {
    const all = settings().folderColors ?? {}
    const { [path]: _, ...rest } = all[account.id] ?? {}
    updateSettings({ folderColors: { ...all, [account.id]: color ? { ...rest, [path]: color } : rest } })
  }
  log.info('mailbox: set a folder color', { account: account.id })
}

type Moved = { from: string; to: string | null }[]

/** Where each path is after `moved`: its new path, null for a folder deleted, or itself. */
function pathAfter(moved: Moved) {
  const changed: Map<string | undefined, string | null> = new Map(moved.map((m) => [m.from, m.to]))
  return (path: string | undefined) => (changed.has(path) ? changed.get(path) : path)
}

/**
 * Updates what Dispatch keeps by folder path after folders were renamed or deleted (`moved` is [{ from, to }], `to` null
 * for a deletion): the colors it stores, the sidebar order and which folders are folded. Gmail and Outlook identify labels and folders by ID, which
 * survives a rename, so a Gmail label keeps its color.
 */
export function pathsChanged(account: Account, moved: Moved) {
  labelCache.delete(account.id)
  forgetGraphFolders(account.id)
  const after = pathAfter(moved)
  const { folderColors = {}, sidebar = {} } = settings()
  const colors = Object.entries(folderColors[account.id] ?? {}).flatMap(([path, color]) => (after(path) ? [[after(path), color]] : []))
  const order = sidebar.folders?.[account.id]?.map(after).filter(Boolean)
  const ours = foldKey(account.id, '')
  const collapsed = sidebar.collapsed?.flatMap((key: string) => {
    if (!key.startsWith(ours)) return [key]
    const to = after(key.slice(ours.length))
    return to ? [foldKey(account.id, to)] : []
  })
  updateSettings({
    ...(!providerOf(account).labels && folderColors[account.id] && { folderColors: { ...folderColors, [account.id]: Object.fromEntries(colors) } }),
    ...((order || collapsed) && { sidebar: { ...sidebar, ...(order && { folders: { ...sidebar.folders, [account.id]: order } }), ...(collapsed && { collapsed }) } }),
  })
}

/**
 * Updates everything that refers to folders by path once the server has renamed or deleted them: what `pathsChanged`
 * does, and filters that move mail to those folders where Dispatch or a Sieve script holds them.
 */
export async function foldersChanged(account: Account, moved: Moved) {
  pathsChanged(account, moved)
  const after = pathAfter(moved)
  if (!moved.some((m) => m.to) || typeof providerOf(account).keeper === 'object') return
  try {
    const { where, rules } = await filters(account)
    if (where !== 'sieve' && where !== 'dispatch') return
    for (const rule of rules.filter((r) => r.then.folder && after(r.then.folder) && after(r.then.folder) !== r.then.folder)) {
      await saveFilter(account, { ...rule, then: { ...rule.then, folder: (after(rule.then.folder) as string) } }, rule.id)
    }
  } catch (error) {
    log.warn('mailbox: could not point filters at a renamed folder', { account: account.id, error })
  }
}

/** Clears the cached labels and folders of an account, e.g. when it signs in again or is removed. */
export function forget(accountId: string) {
  labelCache.delete(accountId)
  forgetGraphFolders(accountId)
  sieve.forget(accountId)
}
onForget(forget)
onSignedInAgain(forget)
