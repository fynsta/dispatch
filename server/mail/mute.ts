import { randomUUID } from 'node:crypto'
import { getAccount, type Account } from '../accounts/accounts.ts'
import { readData, writeData } from '../files.ts'
import { onForget } from '../forget.ts'
import { handOver } from '../link.ts'
import * as cached from './cacheReading.ts'
import { intoInbox, moveFrom, onMoved } from './moving.ts'
import * as outbox from './outbox.ts'
import type { Conversation, Item } from '../api/mail.js'
import type { Moved } from './outboxActions.ts'
import * as finding from './finding.ts'

const DONE = { role: 'archive' }

export type Entry = { id: string; accountId: string; threadId: string | null; ids: string[]; subject: string; list?: string; queued?: string[] }

export type Arrived = { uid: number; messageId: string | null; threadId?: string | null; parents?: string[]; list?: string }

export const muted = (): Entry[] => readData('muted.json', [])
export const saveMuted = (list: Entry[]) => writeData('muted.json', list)

handOver('muted', () => ({ muted: muted() }), { muted: [] })
onForget((id: string) => saveMuted(muted().filter((e) => e.accountId !== id)))

const matches = (entry: Entry, { threadId, ids = [], list }: { threadId?: string | null; ids?: string[]; list?: string }) =>
  entry.list ? entry.list === list : Boolean((threadId && entry.threadId === threadId) || ids.some((id) => entry.ids.includes(id)))

const entryFor = (list: Entry[], accountId: string, m: Arrived) =>
  list.find((e) => e.accountId === accountId && matches(e, { threadId: m.threadId, ids: ([m.messageId, ...(m.parents ?? [])].filter(Boolean) as string[]), list: m.list }))

export const isMuted = (account: Account, m: Arrived) => Boolean(entryFor(muted(), account.id, m))

export const list = () => muted().map(({ accountId, threadId, ids, list, subject }) => (list ? { accountId, threadId, ids, list, name: subject } : { accountId, threadId, ids }))

export async function mute(threads: (Conversation & { subject?: string })[], list?: { accountId: string; id: string; name?: string }) {
  if (list) return muteList(threads, list)
  const undo: Moved[] = []
  for (const { items, ids = [], threadId = null, subject = '' } of threads) {
    const account = getAccount(items[0].accountId)
    const conversation = { threadId, ids: ([...new Set([...ids, ...items.map((i) => i.messageId)].filter(Boolean))] as string[]) }
    const entry = { id: randomUUID(), accountId: account.id, subject, ...conversation }
    const before = muted()
    saveMuted([...before.filter((e) => e.accountId !== account.id || !matches(e, conversation)), entry])
    const moved = await moveFrom(account, items[0].folder, items, DONE).catch((error) => (saveMuted(before), Promise.reject(error)))
    if (moved) (undo.push(moved), waiting(entry.id, moved))
  }
  return undo
}

const waiting = (id: string, moved: Moved) => moved.queued && saveMuted(muted().map((e) => (e.id === id ? { ...e, queued: [...(e.queued ?? []), (moved.queued as string)] } : e)))

outbox.onCancelled((action) => {
  if (action.kind === 'move' && muted().some((e) => e.queued?.includes(action.id))) saveMuted(muted().filter((e) => !e.queued?.includes(action.id)))
})

async function muteList(threads: Conversation[], { accountId, id, name }: { accountId: string; id: string; name?: string }) {
  const account = getAccount(accountId)
  const entry: Entry = { id: randomUUID(), accountId: account.id, list: id, subject: name ?? id, threadId: null, ids: [] }
  const before = muted()
  saveMuted([...before.filter((e) => e.accountId !== account.id || e.list !== id), entry])
  const undo: Moved[] = []
  try {
    for (const { items } of threads) {
      const moved = await moveFrom(account, items[0].folder, items, DONE)
      if (moved) (undo.push(moved), waiting(entry.id, moved))
    }
  } catch (error) {
    if (!undo.length) saveMuted(before)
    throw error
  }
  const taken = new Set(threads.flatMap((t) => t.items.map((i) => i.messageId)))
  const kept = cached.inList(account.id, 'INBOX', id)
  const rest = kept.whole ? kept.messages : await finding.inList(account, 'INBOX', id).catch(() => kept.messages)
  const more = rest.filter((m) => !taken.has(m.messageId)).map((m) => ({ accountId: account.id, folder: 'INBOX', uid: m.uid, messageId: m.messageId }))
  if (more.length) {
    const moved = await moveFrom(account, 'INBOX', more, DONE)
    if (moved) (undo.push(moved), waiting(entry.id, moved))
  }
  return undo
}

export function unmute(threads: Conversation[], list?: { accountId: string; id: string }) {
  if (list) return saveMuted(muted().filter((e) => e.accountId !== list.accountId || e.list !== list.id))
  saveMuted(muted().filter((e) => !threads.some((t) => t.items[0].accountId === e.accountId && matches(e, { threadId: t.threadId, ids: ([...(t.ids ?? []), ...t.items.map((i) => i.messageId)] as string[]) }))))
}

export function forget(items: Pick<Item, 'accountId' | 'messageId'>[]) {
  const before = muted()
  const after = before.filter((e) => !items.some((i) => i.accountId === e.accountId && i.messageId && e.ids.includes(i.messageId)))
  if (after.length !== before.length) saveMuted(after)
}
onMoved(({ items, to }) => {
  if (intoInbox(to)) forget(items)
})

export function filings<M extends Arrived>(account: Account, messages: M[]) {
  const all = muted()
  const hits = messages.filter((m) => entryFor(all, account.id, m))
  if (!hits.length) return []
  saveMuted(
    all.map((e) => {
      const more = e.list ? [] : hits.filter((m) => entryFor([e], account.id, m)).map((m) => m.messageId)
      return more.length ? { ...e, ids: [...new Set([...e.ids, ...(more.filter(Boolean) as string[])])] } : e
    }),
  )
  return hits.map((message) => ({ message, flags: ['\\Seen'], to: DONE }))
}
