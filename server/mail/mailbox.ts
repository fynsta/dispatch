import { randomUUID } from 'node:crypto'
import { isAddress } from '../text/addresses.ts'
import { organisationOf } from '../net/hosts.ts'
import { localRules, ruleOf, saveLocalRules, type Listed, type NewRule, type Rule } from './rules.ts'
import { storedSetting } from '../settings.ts'
import { serverRuns } from '../link.ts'
import * as gmailFilters from './gmailFilters.ts'
import * as graphRules from './graphRules.ts'
import * as log from '../log.ts'
import * as sieve from './sieve.ts'
import { saveSieveRules, sieveRules } from './sieveScript.ts'
import { providerOf } from './providers.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { Folders, type AutoReplyState, type Filters, type FilterThen, type FilterWhen, type Keeper } from '../api/mail.ts'
import type { Account } from '../accounts/accounts.ts'
import * as mailFolders from './folders.ts'
import { filtersMoveInto } from './foldernames.ts'

export type ReplyCan = Omit<NonNullable<AutoReplyState>, 'value' | 'where'> & { where: Exclude<Keeper, 'dispatch'> }

type FilterCan = Omit<Filters, 'rules' | 'foreign'>

type Keeping = { list: (account: Account) => Promise<Listed>; save: (account: Account, rule: NewRule, id?: string | null) => Promise<string>; remove: (account: Account, id: string) => Promise<unknown> }

const WHEN: (keyof FilterWhen)[] = ['from', 'to', 'subject', 'words', 'unless', 'attachment']
const BY_SEARCH = WHEN.map((w) => (w === 'words' ? 'search' : w))
const THEN: (keyof FilterThen)[] = ['folder', 'label', 'archive', 'read', 'star', 'trash', 'forward']
const UNLABELLED = THEN.filter((t) => t !== 'label')
const keptHere = (): FilterCan => ({ where: 'dispatch', when: BY_SEARCH, then: UNLABELLED.filter((t) => t !== 'forward' || serverRuns()) })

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
    ...(can.where === 'google' && { forwardsTo: await gmailFilters.forwardsTo(account) }),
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
    google: gmailFilters,
    microsoft: graphRules,
    sieve: keptWhole(sieveRules, saveSieveRules),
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
      const id = await host.save(account, { when: { senders: part }, then: { spam: true, read: true }, name: BLOCK_NAME }, before?.id)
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
