import { getAccount, listAccounts } from '../accounts/accounts.ts'
import * as cached from './cacheReading.ts'
import { identities } from './identities.ts'
import { shownMessage } from './reading.ts'
import * as outbox from './outbox.ts'
import * as categories from './categories.ts'
import { labelsAreFolders, providerOf } from './providers.ts'
import { isMe, serversOnly, tokens } from '../query.ts'
import * as sync from './sync.ts'
import { beforeText, beforeTextOrFiles } from './mailKeptSince.ts'
import type { MailAccount } from './imap.ts'
import type { Conversation, Folder, Item, Label, Message, Moved, SearchOrder, Summary } from '../api/mail.ts'
import type { Back, Flag, To } from './outboxActions.ts'
import type { Split } from './splits.ts'
import * as cachePages from './cachePages.ts'
import { byRelevanceTo } from './relevant.ts'
import * as mailFolders from './folders.ts'
import * as finding from './finding.ts'
import { cursorAt, EVERY, listedId, oncePerMessage, positionAt } from './listed.ts'
import { isDownloading } from './downloading.ts'
import { answeringMissing } from './answering.ts'
import { answerableSplit } from './splitQueries.ts'

type ConversationOf = { threadId?: string | null; ids?: string[] }
type Paged = { messages: Summary[]; next: string | number | null; left?: number }
type Found = Omit<Paged, 'next'> & { next?: string | number | null; deeper?: boolean }

export type MessageOptions = { whole?: boolean }

type PageOfFound = { at?: string | null; most?: number; order?: SearchOrder }
type SearchOptions = PageOfFound & { deep?: boolean }

const IMAP_FLAG_OF = { seen: '\\Seen', starred: '\\Flagged' } as const satisfies Record<string, Flag>

export type Source = {
  id: string
  email: string
  folders(): Promise<Folder[]>
  labels?(): Promise<Label[]>
  page(path: string, at?: string | number | null, split?: Split | null, oldest?: boolean, size?: number): Promise<Paged>
  search(path: string, q: string, options?: SearchOptions): Promise<Found>
  best(path: string, q: string): Promise<Summary[]>
  message(path: string, uid: number | string, options?: MessageOptions): Promise<Message>
  conversation(path: string, of: ConversationOf): Promise<Summary[]>
  trashed(path: string, of: ConversationOf): Promise<Summary[]>
  inFolder(path: string, of: ConversationOf): Promise<Summary[]>
  setFlag(path: string, uids: (number | string)[], flag: keyof typeof IMAP_FLAG_OF, value: boolean): Promise<unknown>
  unread(): Promise<number>
  unreadUids(path: string): Promise<number[]>
  move(folder: string, items: Item[], to: To): Promise<Moved | null>
  restore(move: Moved): Promise<Back[] | null>
  refresh(path?: string): Promise<unknown>
} & ({ kind: 'mail'; account: MailAccount } | { kind: 'feeds' })

const added: Map<string, { source: Source; shown: () => boolean }> = new Map()

export const addSource = (source: Source, shown: () => boolean) => void added.set(source.id, { source, shown })

export const shownSources = (): Source[] => [...listAccounts().map(mailSource), ...[...added.values()].filter((a) => a.shown()).map((a) => a.source)]

export const sourceOf = (id: string): Source => added.get(id)?.source ?? mailSource(getAccount(id))

const PAGE = 50

export async function everyFound(search: Source['search'], path: string, q: string) {
  const found = await search(path, q, { most: EVERY })
  const deeper = found.deeper ? (await search(path, q, { deep: true, most: EVERY })).messages : []
  const messages = oncePerMessage([...found.messages, ...deeper], (m) => m.messageId ?? m.id)
  return { messages: messages.slice(0, EVERY), more: messages.length > EVERY || found.messages.length === EVERY }
}

export async function restOf(threads: Conversation[], only = (t: Conversation) => t.items.map((i) => i.folder)) {
  const found: Item[] = []
  for (const thread of threads) {
    const known = new Set(thread.items.map(listedId))
    for (const folder of new Set(only(thread))) {
      const { accountId } = thread.items[0]
      const messages = await sourceOf(accountId)
        .inFolder(folder, { threadId: thread.threadId, ids: thread.ids ?? [] })
        .catch(() => [])
      const items = messages.filter((m) => !m.draft).map(({ uid, messageId }) => ({ accountId, folder, uid, messageId }))
      found.push(...items.filter((item) => !known.has(listedId(item))))
    }
  }
  return found
}

function keptWhole(accountId: string, folders: string[], of: ConversationOf) {
  if (!cached.allCopied(accountId, folders)) return null
  const kept = cachePages.conversation(accountId, folders, of)
  return answeringMissing(kept).every((reply) => cached.syncedSince(accountId, folders, reply.date)) ? kept : null
}

async function foldersWithColors(account: MailAccount) {
  const [folders, colors] = await Promise.all([mailFolders.shownFolders(account), outbox.folderColors(account)])
  return folders.map((folder) => {
    const color = colors[folder.path]
    return color ? { ...folder, color } : folder
  })
}

function mailSource(account: MailAccount): Source {
  const search = (path: string, q: string, { deep, ...page }: SearchOptions = {}) => (deep ? searchDeeper : searchCopyFirst)(account, path, q, page)
  const inFolder = async (path: string, of: ConversationOf): Promise<Summary[]> =>
    cached.isOpen() && cached.isCopied(account.id, path) ? cachePages.conversation(account.id, [path], of) : finding.inConversation(account, path, of)
  return {
    id: account.id,
    email: account.email,
    kind: 'mail' as const,
    account,
    folders: () => foldersWithColors(account),
    ...(providerOf(account).labels === 'categories' && { labels: () => categories.labels(account) }),
    async page(path: string, at?: string | number | null, split?: Split | null, oldest = false, size = PAGE) {
      if (at == null) sync.soon(account, path)
      if (split && !split.homes.length) return { messages: [], next: null }
      const copyPaged = copyCursor(at) != null
      if ((at == null || copyPaged) && cached.isCopied(account.id, path)) return pageFromCopy(account, path, at, await answerableSplit(account, split), oldest, size)
      if (copyPaged) return { messages: [], next: null, left: 0 }
      await outbox.ready(account.id).catch(() => {})
      if (split && !split.homes.includes(-1)) return splitFromServer(account, path, split, at, size)
      return finding.page(account, path, at, oldest, size)
    },
    search,
    best: (path: string, q: string) => bestIn(account, path, q),
    message: (path: string, uid: number | string) => shownMessage(account, path, uid),
    async conversation(path: string, of: ConversationOf) {
      const folders = cached.isOpen() ? await finding.conversationFolders(account, path) : []
      const whole = keptWhole(account.id, folders, of)
      if (whole) return whole
      // IMAP answers one command at a time, so a search would hold up the message being opened.
      if (isDownloading(account.id, folders)) return cachePages.conversation(account.id, folders, of)
      return finding.conversation(account, path, of)
    },
    async trashed(path: string, of: ConversationOf) {
      const trash = await mailFolders.folderFor(account, 'trash')
      if (!trash || trash === path) return []
      return oncePerMessage(await inFolder(trash, of), (m) => m.messageId).filter((m) => !m.draft)
    },
    inFolder,
    setFlag: (path: string, uids: (number | string)[], flag: keyof typeof IMAP_FLAG_OF, value: boolean) => outbox.flag(account, path, uids, IMAP_FLAG_OF[flag], value),
    unread: () => finding.unread(account),
    unreadUids: async (path: string) => (await everyFound(search, path, `is:unread in:"${path}"`)).messages.flatMap((m) => (m.folder === path ? [m.uid] : [])),
    move: (folder: string, items: Item[], to: To) => outbox.move(account, folder, items, to),
    restore: (move: Moved) => outbox.restore(account, move),
    refresh: () => sync.refresh(account),
  }
}

const COPY_CURSOR = 'cache:'
const copyCursor = (at: string | number | null | undefined) => (String(at ?? '').startsWith(COPY_CURSOR) ? String(at).slice(COPY_CURSOR.length) : null)

async function splitFromServer(account: MailAccount, path: string, split: Split, at: string | number | null | undefined, size: number) {
  return { messages: at == null ? await finding.search(account, path, `${split.queries[split.homes[0]]} in:inbox`, split.own, size) : [], next: null }
}

function pageFromCopy(account: MailAccount, path: string, at: string | number | null | undefined, split: Split | null | undefined, oldest: boolean, size: number) {
  const key = copyCursor(at)
  const after = key ? positionAt(key) : null
  const { messages, left } = cachePages.pageAfter(account.id, path, after, size, split, oldest)
  const last = messages.at(-1)
  return { messages, next: left && last ? `${COPY_CURSOR}${cursorAt({ date: last.woke ?? last.date, uid: last.uid })}` : null, left }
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
  return cachePages.withPassages(byRelevanceTo(q, newest).slice(0, BEST), q)
}

async function searchCopyFirst(account: MailAccount, path: string, q: string, { at, most, order }: PageOfFound): Promise<{ messages: Summary[]; next: string | null; left: number; deeper?: boolean }> {
  if (copyCursor(at) != null && !cached.isCopied(account.id)) return { messages: [], next: null, left: 0 }
  const own = await addressesForMe(account, q)
  if (!copyCanAnswer(account, q) || String(at ?? '').startsWith('imap:')) return finding.searchPage(account, path, q, at, own, most)
  const { places, copied } = await copiedPlaces(account, path, q)
  const cursor = copyCursor(at)
  const after = cursor ? JSON.parse(cursor) : null
  const { messages, left } = cachePages.searchPage(account.id, copied, q, { after, own, most, order })
  const last = messages.at(-1)
  return {
    messages,
    next: left && last ? `${COPY_CURSOR}${JSON.stringify(cachePages.afterOf(last))}` : null,
    left,
    ...(!at && { deeper: copied.length < places.length || tokens(q).some((t) => !t.key) }),
  }
}

async function searchDeeper(account: MailAccount, path: string, q: string, { at, most }: PageOfFound) {
  const own = await addressesForMe(account, q)
  if (!copyCanAnswer(account, q)) return finding.searchPage(account, path, q, at, own, most)
  const { places, copied } = await copiedPlaces(account, path, q)
  // Gmail searches what attachments say; most IMAP servers don't.
  const unkept = labelsAreFolders(account) ? beforeTextOrFiles() : beforeText()
  return finding.searchPage(account, path, copied.length < places.length ? q : `${q} ${unkept}`, at, own, most)
}

export async function firstFound<T>(accounts: MailAccount[], query: string, read: (account: MailAccount, m: Summary) => Promise<T | null | undefined | false>) {
  for (const account of accounts) {
    for (const m of (await searchCopyFirst(account, 'INBOX', query, { most: 5 }).catch(() => ({ messages: [] }))).messages) {
      const found = await read(account, m)
      if (found) return { account, m, found }
    }
  }
  return null
}

