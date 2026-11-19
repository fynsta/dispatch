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
import * as changes from './changes.ts'

const DONE = { role: 'archive' }

/*
 * Muted conversations in muted.json: { id, accountId, threadId, ids, subject }. `ids` are the Message-IDs of the
 * conversation's messages and of the messages they answer (used to recognize later arrivals); `threadId` is the host's
 * thread ID when it has one. A muted mailing list is { id, accountId, list, subject, threadId: null, ids: [] } where
 * `list` is the List-Id and `subject` the list name; all its mail matches by List-Id.
 * `queued` holds the outbox actions (outbox.ts) that mark the conversation done while its server is unreachable;
 * cancelling one of them also ends the mute.
 * Muting marks a conversation done, and later arrivals go straight to Done, marked read.
 */

export type Entry = { id: string; accountId: string; threadId: string | null; ids: string[]; subject: string; list?: string; queued?: string[] }

export type Arrived = { uid: number; messageId: string | null; threadId?: string | null; parents?: string[]; list?: string }

export const muted = (): Entry[] => readData('muted.json', [])
export const saveMuted = (list: Entry[]) => writeData('muted.json', list)

// The linked Dispatch server mutes new mail as this Mac would.
handOver('muted', () => ({ muted: muted() }), { muted: [] })
onForget((id: string) => saveMuted(muted().filter((e) => e.accountId !== id)))

const matches = (entry: Entry, { threadId, ids = [], list }: { threadId?: string | null; ids?: string[]; list?: string }) =>
  entry.list ? entry.list === list : Boolean((threadId && entry.threadId === threadId) || ids.some((id) => entry.ids.includes(id)))

/** The muted entry a message belongs to, matched by thread ID, Message-IDs (its own and those it answers) or List-Id. */
const entryFor = (list: Entry[], accountId: string, m: Arrived) =>
  list.find((e) => e.accountId === accountId && matches(e, { threadId: m.threadId, ids: ([m.messageId, ...(m.parents ?? [])].filter(Boolean) as string[]), list: m.list }))

/** Whether a message belongs to a muted conversation (muffle would move it out of the inbox). */
export const isMuted = (account: Account, m: Arrived) => Boolean(entryFor(muted(), account.id, m))

/** For the UI: muted conversations (thread IDs and Message-IDs) and muted lists (List-Id and name). */
export const list = () => muted().map(({ accountId, threadId, ids, list, subject }) => (list ? { accountId, threadId, ids, list, name: subject } : { accountId, threadId, ids }))

/**
 * Mutes conversations ({ items, ids, threadId, subject } each) and marks them done (queued if the server is offline);
 * returns undo moves like `mail.move`. With `list` ({ accountId, id, name }) it mutes the mailing list instead and also
 * marks all of the list's inbox mail done.
 */
export async function mute(threads: (Conversation & { subject?: string })[], list?: { accountId: string; id: string; name?: string }) {
  if (list) return muteList(threads, list)
  const undo: Moved[] = []
  for (const { items, ids = [], threadId = null, subject = '' } of threads) {
    const account = getAccount(items[0].accountId)
    const conversation = { threadId, ids: ([...new Set([...ids, ...items.map((i) => i.messageId)].filter(Boolean))] as string[]) }
    const entry = { id: randomUUID(), accountId: account.id, subject, ...conversation }
    const before = muted()
    saveMuted([...before.filter((e) => e.accountId !== account.id || !matches(e, conversation)), entry])
    // If the move fails the conversation isn't done, so roll back the mute too.
    const moved = await moveFrom(account, items[0].folder, items, DONE).catch((error) => (saveMuted(before), Promise.reject(error)))
    if (moved) (undo.push(moved), waiting(entry.id, moved))
  }
  return undo
}

/** Records that the entry's move is queued offline, so cancelling the move also cancels the mute. */
const waiting = (id: string, moved: Moved) => moved.queued && saveMuted(muted().map((e) => (e.id === id ? { ...e, queued: [...(e.queued ?? []), (moved.queued as string)] } : e)))

// A queued Done that the user cancels never happened, so its mute is removed too.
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
    // If the first move fails nothing was done, so the list isn't muted.
    if (!undo.length) saveMuted(before)
    throw error
  }
  // Also move the rest of the list's inbox mail, asking the server only while the copy can't tell it all; later arrivals are muted anyway.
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

/** Unmutes conversations (same shape as for `mute`); with `list`, unmutes the mailing list instead. */
export function unmute(threads: Conversation[], list?: { accountId: string; id: string }) {
  if (list) return saveMuted(muted().filter((e) => e.accountId !== list.accountId || e.list !== list.id))
  saveMuted(muted().filter((e) => !threads.some((t) => t.items[0].accountId === e.accountId && matches(e, { threadId: t.threadId, ids: ([...(t.ids ?? []), ...t.items.map((i) => i.messageId)] as string[]) }))))
}

/** Unmutes the conversations of messages the user moved back to the inbox by hand. */
export function forget(items: Pick<Item, 'accountId' | 'messageId'>[]) {
  const before = muted()
  const after = before.filter((e) => !items.some((i) => i.accountId === e.accountId && i.messageId && e.ids.includes(i.messageId)))
  if (after.length !== before.length) saveMuted(after)
}
onMoved(({ items, to }) => {
  if (intoInbox(to)) forget(items)
})

/**
 * Moves the new inbox `messages` that belong to muted conversations to Done, marked read, and returns the rest. Their
 * Message-IDs are added to the conversation so replies to them are recognized too.
 */
export async function muffle<M extends Arrived>(account: Account, messages: M[]) {
  const all = muted()
  const hits = messages.filter((m) => entryFor(all, account.id, m))
  if (!hits.length) return messages
  saveMuted(
    all.map((e) => {
      const more = e.list ? [] : hits.filter((m) => entryFor([e], account.id, m)).map((m) => m.messageId)
      return more.length ? { ...e, ids: [...new Set([...e.ids, ...(more.filter(Boolean) as string[])])] } : e
    }),
  )
  await changes.refresh(account, 'INBOX')
  await changes.setFlag(account, 'INBOX', hits.map((m) => m.uid), '\\Seen', true)
  await changes.move(account, 'INBOX', hits.map((m) => ({ uid: m.uid, messageId: m.messageId })), { role: 'archive' })
  return messages.filter((m) => !hits.includes(m))
}

/** Mutes mail that arrived while Dispatch wasn't running; returns how many messages left the inbox. */
export async function sweep(account: Account) {
  let count = 0
  for (const entry of muted().filter((e) => e.accountId === account.id)) {
    const found: Arrived[] = await (entry.list ? finding.inList(account, 'INBOX', entry.list) : finding.inConversation(account, 'INBOX', entry))
    count += found.length - (await muffle(account, found)).length
  }
  return count
}
