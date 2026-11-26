import { findAccount, getAccount, listAccounts, type Account } from '../accounts/accounts.ts'
import * as cached from './cacheReading.ts'
import * as calendars from '../calendar/calendars.ts'
import { keepLinks } from '../calendar/links.ts'
import { addressesOf, identities } from './identities.ts'
import { enrich, fromCopy, messageOf, readMessage } from './reading.ts'
import { checked } from './checked.ts'
import { learnOrganizer, meetingOfMail } from './invitations.ts'
import * as outbox from './outbox.ts'
import { labelsAreFolders, providerOf } from './providers.ts'
import { roleSearch } from './foldernames.ts'
import { idQuery } from '../text/addresses.ts'
import { isMe, serversOnly, tokens } from '../query.ts'
import * as sync from './sync.ts'
import { textSince } from './mailKeptSince.ts'
import type { MailAccount } from './imap.ts'
import type { Conversation, Folder, Item, Message, Moved, Summary } from '../api/mail.js'
import type { Back, Flag, Thread, To } from './outboxActions.ts'
import { FLAG_FIELDS } from './cache.ts'
import { splitsOf, type Split } from './splits.ts'
import type { SavedSearch } from '../api/settings.js'
import type { Parsed } from './messages.ts'
import * as cachePages from './cachePages.ts'
import { byRelevanceTo } from './relevant.ts'
import * as reading from '../calendar/reading.ts'
import * as mailFolders from './folders.ts'
import * as finding from './finding.ts'
import { answeringMissing } from './answering.ts'
import * as mailMessages from './messages.ts'

type ConversationOf = { threadId?: string | null; ids?: string[] }
type Paged = { messages: Summary[]; next: string | number | null; left?: number }

export type MessageOptions = { whole?: boolean; writtenTo?: () => ReadonlyMap<string, string> }

export type Source = {
  id: string
  email: string
  folders(): Promise<Folder[]>
  page(path: string, at?: string | number | null, split?: Split | null, oldest?: boolean, size?: number): Promise<Paged>
  search(path: string, q: string, deep?: boolean, at?: string | null, most?: number): Promise<Omit<Paged, 'next'> & { next?: string | number | null; deeper?: boolean }>
  best(path: string, q: string): Promise<Summary[]>
  message(path: string, uid: number | string, options?: MessageOptions): Promise<Message>
  conversation(path: string, of: ConversationOf): Promise<Summary[]>
  inFolder(path: string, of: ConversationOf): Promise<Summary[]>
  setFlag(path: string, uids: (number | string)[], flag: keyof typeof FLAGS, value: boolean): Promise<unknown>
  unread(): Promise<number>
  move(folder: string, items: Item[], to: To): Promise<Moved | null>
  restore(move: Moved): Promise<Back[] | null>
} & ({ kind: 'mail'; account: MailAccount } | { kind: 'feeds' })

const added: Map<string, { source: Source; shown: () => boolean }> = new Map()

export const addSource = (source: Source, shown: () => boolean) => void added.set(source.id, { source, shown })

export const all = (): Source[] => [...listAccounts().map(mailSource), ...[...added.values()].filter((a) => a.shown()).map((a) => a.source)]

export const sourceOf = (id: string): Source => added.get(id)?.source ?? mailSource(getAccount(id))

export async function roleView(account: MailAccount, role: string): Promise<{ path?: string; query?: string } | null> {
  const query = roleSearch(account, role)
  if (query) return { query }
  const path = await mailFolders.folderFor(account, role).catch(() => undefined)
  if (path) return { path }
  if (role === 'starred') return { query: 'is:starred' }
  return null
}

const PAGE = 50

export async function label(account: Account, conversations: Thread[], change: { add: string[]; remove: string[] }, subjects: string[]) {
  await outbox.label(account, conversations, change, subjects)
  if (labelsAreFolders(account)) for (const path of change.add) if (cached.folder(account.id, path)) sync.soon(account, path)
}

export async function restOf(threads: Conversation[], only = (t: Conversation) => t.items.map((i) => i.folder)) {
  const found: Item[] = []
  for (const thread of threads) {
    const known = new Set(thread.items.map((i) => `${i.accountId}\n${i.folder}\n${i.uid}`))
    for (const folder of new Set(only(thread))) {
      const accountId = thread.items[0].accountId
      const messages = await sourceOf(accountId)
        .inFolder(folder, { threadId: thread.threadId, ids: thread.ids ?? [] })
        .catch(() => [])
      for (const m of messages)
        if (!known.has(`${accountId}\n${folder}\n${m.uid}`) && !m.draft)
          found.push({ accountId, folder, uid: m.uid, messageId: m.messageId })
    }
  }
  return found
}

const FLAGS = Object.fromEntries(Object.entries(FLAG_FIELDS).map(([flag, field]) => [field, flag])) as Record<'seen' | 'starred', Flag>

function keptWhole(accountId: string, folders: string[], of: ConversationOf) {
  if (!cached.allCopied(accountId, folders)) return null
  const kept = cachePages.conversation(accountId, folders, of)
  return answeringMissing(kept).every((reply) => cached.syncedSince(accountId, folders, reply.date)) ? kept : null
}

function mailSource(account: MailAccount): Source {
  return {
    id: account.id,
    email: account.email,
    kind: 'mail' as const,
    account,
    folders: () => mailFolders.shownFolders(account),
    async page(path: string, at?: string | number | null, split?: Split | null, oldest = false, size = PAGE) {
      if (at == null) sync.soon(account, path)
      if (split && !split.homes.length) return { messages: [], next: null }
      if (copyCursor(at) != null && !cached.isCopied(account.id, path))
        return { messages: [], next: null, left: 0 }
      if (cached.isCopied(account.id, path) && (at == null || copyCursor(at) != null))
        return kept(account, path, at, await onServer(account, split), oldest, size)
      await outbox.ready(account.id).catch(() => {})
      if (split && !split.homes.includes(-1))
        return {
          messages:
            at == null
              ? await finding.search(account, path, `${split.queries[split.homes[0]]} in:inbox`, split.own, size)
              : [],
          next: null,
        }
      return finding.page(account, path, at, oldest, size)
    },
    search: (path: string, q: string, deep?: boolean, at?: string | null, most?: number) => find(account, path, q, deep, at, most),
    best: (path: string, q: string) => bestIn(account, path, q),
    async message(path: string, uid: number | string, { writtenTo = () => new Map() }: MessageOptions = {}): Promise<Message> {
      let parsed: Parsed
      try {
        parsed = await readMessage(account, path, uid)
      } catch (error) {
        parsed = await fromCopy(account, path, uid, error)
      }
      const inSpam = (await mailFolders.roleOf(account, path).catch(() => null)) === 'spam'
      const found = await enrich(parsed, account, writtenTo(), inSpam)
      learnOrganizer(account, parsed)
      for (const [kind, bookings] of Object.entries(found.holds))
        checked('its links to its events', () => keepLinks(account.id, parsed.messageId, kind, bookings), null)
      if (found.gmailAdds) calendars.hurry(account.id, Date.parse(found.gmailAdds))
      return messageOf(parsed, found)
    },
    async conversation(path: string, { threadId, ids }: ConversationOf) {
      const folders = cached.isOpen() ? await finding.conversationFolders(account, path) : []
      return keptWhole(account.id, folders, { threadId, ids }) ?? finding.conversation(account, path, { threadId, ids })
    },
    async inFolder(path: string, { threadId, ids }: ConversationOf) {
      if (cached.isOpen() && cached.isCopied(account.id, path))
        return cachePages.conversation(account.id, [path], { threadId, ids })
      return finding.inConversation(account, path, { threadId, ids })
    },
    setFlag: (path: string, uids: (number | string)[], flag: keyof typeof FLAGS, value: boolean) => outbox.flag(account, path, uids, FLAGS[flag], value),
    unread: () => finding.unread(account),
    move: (folder: string, items: Item[], to: To) => outbox.move(account, folder, items, to),
    restore: (move: Moved) => outbox.restore(account, move),
  }
}

async function answerable(account: MailAccount, query: string, own: string[]) {
  if (!serversOnly(query, providerOf(account))) return query
  const found = await finding.search(account, 'INBOX', `${query} in:inbox`, own, SPLIT_MOST)
  return found.flatMap((m) => (m.messageId ? [idQuery(m.messageId)] : [])).join(' OR ') || 'rfc822msgid:none@dispatch.invalid'
}
const SPLIT_MOST = 500

const onServer = async (account: MailAccount, split?: Split | null) =>
  split && { ...split, queries: await Promise.all(split.queries.map((q) => answerable(account, q, split.own))) }

export const answerableSplits = (account: MailAccount, searches: SavedSearch[] = []) => {
  const splitting = new Set(splitsOf(searches, account.id))
  const own = addressesOf(account)
  return Promise.all(searches.map(async (s) => (splitting.has(s) ? { ...s, query: await answerable(account, s.query, own).catch(() => s.query) } : s)))
}

const COPY_CURSOR = 'cache:'
const copyCursor = (at: string | number | null | undefined) => (String(at ?? '').startsWith(COPY_CURSOR) ? String(at).slice(COPY_CURSOR.length) : null)

function kept(account: MailAccount, path: string, at: string | number | null | undefined, split: Split | null | undefined, oldest: boolean, size = PAGE) {
  const key = copyCursor(at)
  const after = key
    ? { date: key.slice(0, key.lastIndexOf(' ')), uid: Number(key.slice(key.lastIndexOf(' ') + 1)) }
    : null
  const { messages, left } = cachePages.pageAfter(account.id, path, after, size, split, oldest)
  const last = messages.at(-1)
  return { messages, next: left && last ? `${COPY_CURSOR}${last.woke ?? last.date} ${last.uid}` : null, left }
}

const BEST = 20
const RANKED_NEWEST = 2000

const addressesForMe = async (account: MailAccount, q: string) => (tokens(q).some((t) => t.key && isMe(t.value)) ? (await identities(account)).map((i) => i.email) : [])
const copyCanAnswer = (account: MailAccount, q: string) => cached.isCopied(account.id) && !serversOnly(q, providerOf(account))

async function copiedPlaces(account: MailAccount, path: string, q: string) {
  const places = await finding.searchFolders(account, path, q)
  return { places, copied: places.filter((p) => cached.folder(account.id, p.path)) }
}

async function bestIn(account: MailAccount, path: string, q: string) {
  if (!copyCanAnswer(account, q)) return []
  const { copied } = await copiedPlaces(account, path, q)
  const newest = cachePages.newestMatches(account.id, copied, q, { own: await addressesForMe(account, q), most: RANKED_NEWEST })
  return byRelevanceTo(q, newest).slice(0, BEST)
}

async function find(account: MailAccount, path: string, q: string, deep?: boolean, at?: string | null, most?: number): Promise<{ messages: Summary[]; next: string | null; left: number; deeper?: boolean }> {
  const own = await addressesForMe(account, q)
  if (copyCursor(at) != null && !cached.isCopied(account.id)) return { messages: [], next: null, left: 0 }
  const server = () => finding.searchPage(account, path, q, at, own, most)
  if (!copyCanAnswer(account, q) || (!deep && String(at ?? '').startsWith('imap:'))) return server()
  const { places, copied } = await copiedPlaces(account, path, q)
  const everywhere = copied.length < places.length
  if (deep) return finding.searchPage(account, path, everywhere ? q : `${q} before:${textSince()}`, at, own, most)
  const cursor = copyCursor(at)
  const after = cursor ? JSON.parse(cursor) : null
  const { messages, left } = cachePages.searchPage(account.id, copied, q, { after, own, most })
  const last = messages.at(-1)
  return {
    messages,
    next: left && last
      ? `${COPY_CURSOR}${JSON.stringify({ date: last.date, uid: last.uid, folder: last.folder, id: last.messageId })}`
      : null,
    left,
    ...(!at && { deeper: everywhere || tokens(q).some((t) => !t.key) }),
  }
}

export async function firstFound<T>(accounts: MailAccount[], query: string, read: (account: MailAccount, m: Summary) => Promise<T | null | undefined | false>) {
  for (const account of accounts) {
    for (const m of (await find(account, 'INBOX', query, false, null, 5).catch(() => ({ messages: [] }))).messages) {
      const found = await read(account, m)
      if (found) return { account, m, found }
    }
  }
  return null
}

export async function callingOff(id: string): Promise<Item | null> {
  const event = reading.event(id)
  const organizer = event?.cancelled && event.organizer?.address
  const account = organizer && findAccount(calendars.accountIdOf(event.calendar))
  if (!account) return null
  const found = await firstFound([account], `in:inbox from:${organizer} "${event.summary.replace(/"/g, '')}"`, async (account, m) => {
    const parsed = await mailMessages.message(account, m.folder, m.uid).catch(() => null)
    return parsed && (await meetingOfMail(account, parsed))?.event === id
  })
  return found && { accountId: found.account.id, folder: found.m.folder, uid: found.m.uid, messageId: found.m.messageId ?? null }
}

