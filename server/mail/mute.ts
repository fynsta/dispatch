import { randomUUID } from 'node:crypto'
import { getAccount } from '../accounts/accounts.ts'
import { readData, writeData } from '../files.ts'
import { onForget } from '../forget.ts'
import * as mail from './mail.ts'
import * as outbox from './outbox.ts'

/*
 * Muted conversations, kept in muted.json as { id, accountId, threadId, ids, subject }: `ids` are the Message-IDs its
 * messages have and answer, by which what comes in for it later is known, and `threadId` is the host's thread ID where it has one.
 * A muted mailing list is kept as { id, accountId, list, subject, threadId: null, ids: [] }, `list` its List-Id and
 * `subject` its name: all its mail is known by that.
 * `queued` lists the outbox actions (outbox.js) that mark it done while its server cannot be reached, which calling off ends the mute with.
 * Muting marks a conversation done, and what comes in for it later goes to Done too, read.
 */

export type Account = import('../accounts/accounts.ts').Account

export type Conversation = import('../api/mail.js').Conversation

export type Moved = import('./outbox.ts').Moved

export type Entry = { id: string; accountId: string; threadId: string | null; ids: string[]; subject: string; list?: string; queued?: string[] }

export type Arrived = { uid: number; messageId: string | null; threadId?: string | null; parents?: string[]; list?: string }

export const muted = (): Entry[] => readData('muted.json', [])
export const saveMuted = (list: Entry[]) => writeData('muted.json', list)
onForget((id: string) => saveMuted(muted().filter((e) => e.accountId !== id)))

const matches = (entry: Entry, { threadId, ids = [], list }: { threadId?: string | null; ids?: string[]; list?: string }) =>
  entry.list ? entry.list === list : Boolean((threadId && entry.threadId === threadId) || ids.some((id) => entry.ids.includes(id)))

/** The muted conversation or list a message belongs to, by its thread ID or the Message-IDs it has and answers, or its List-Id. */
const entryFor = (list: Entry[], accountId: string, m: Arrived) =>
  list.find((e) => e.accountId === accountId && matches(e, { threadId: m.threadId, ids: ([m.messageId, ...(m.parents ?? [])].filter(Boolean) as string[]), list: m.list }))

/** Whether a message belongs to a muted conversation, as muffle would take it out of the inbox. */
export const isMuted = (account: Account, m: Arrived) => Boolean(entryFor(muted(), account.id, m))

/** For the UI: which conversations are muted, by their thread IDs and Message-IDs, and which lists, by their List-Ids and names. */
export const list = () => muted().map(({ accountId, threadId, ids, list, subject }) => (list ? { accountId, threadId, ids, list, name: subject } : { accountId, threadId, ids }))

/**
 * Mutes conversations ({ items, ids, threadId, subject } each) and marks them done, offline once the server answers; returns
 * how to move them back, as `mail.move` does. With `list` ({ accountId, id, name }), mutes the list they came through
 * instead, and marks done all of its mail in the inbox too.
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
    // A move that fails is no Done, so what comes in for the conversation later is not to go to Done either.
    const moved = await outbox.move(account, items[0].folder, items, { role: 'archive' }).catch((error) => (saveMuted(before), Promise.reject(error)))
    if (moved) (undo.push(moved), waiting(entry.id, moved))
  }
  return undo
}

/** Keeps that a muted entry's move waits offline, so that calling the move off calls the mute off too. */
const waiting = (id: string, moved: Moved) => moved.queued && saveMuted(muted().map((e) => (e.id === id ? { ...e, queued: [...(e.queued ?? []), (moved.queued as string)] } : e)))

// A Done called off while it waited offline, as the outbox's list lets the user, did not happen: nor did its mute.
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
      const moved = await outbox.move(account, items[0].folder, items, { role: 'archive' })
      if (moved) (undo.push(moved), waiting(entry.id, moved))
    }
  } catch (error) {
    // Where the first move fails nothing was done, and the list is not muted.
    if (!undo.length) saveMuted(before)
    throw error
  }
  // The rest of the list's mail in the inbox, which the server is asked for: offline, what comes in later is muted all the same.
  const taken = new Set(threads.flatMap((t) => t.items.map((i) => i.messageId)))
  const rest = await mail.inList(account, 'INBOX', id).catch(() => [])
  const more = rest.filter((m) => !taken.has(m.messageId)).map((m) => ({ accountId: account.id, folder: 'INBOX', uid: m.uid, messageId: m.messageId }))
  if (more.length) {
    const moved = await outbox.move(account, 'INBOX', more, { role: 'archive' })
    if (moved) (undo.push(moved), waiting(entry.id, moved))
  }
  return undo
}

/**
 * Unmutes conversations, named as for `mute`; with `list`, the list they came through instead.
 */
export function unmute(threads: Conversation[], list?: { accountId: string; id: string }) {
  if (list) return saveMuted(muted().filter((e) => e.accountId !== list.accountId || e.list !== list.id))
  saveMuted(muted().filter((e) => !threads.some((t) => t.items[0].accountId === e.accountId && matches(e, { threadId: t.threadId, ids: ([...(t.ids ?? []), ...t.items.map((i) => i.messageId)] as string[]) }))))
}

/**
 * Messages moved to the inbox by hand are wanted there: their conversations are no longer muted.
 */
export function forget(items: import('../api/mail.js').Item[]) {
  const before = muted()
  const after = before.filter((e) => !items.some((i) => i.accountId === e.accountId && i.messageId && e.ids.includes(i.messageId)))
  if (after.length !== before.length) saveMuted(after)
}

/**
 * Takes the messages among `messages`, new in the inbox, that belong to muted conversations out of it, to Done and read,
 * and returns the others. Their Message-IDs join their conversation's, so that answers to them are known too.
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
  await mail.refresh(account, 'INBOX')
  await mail.setFlag(account, 'INBOX', hits.map((m) => m.uid), '\\Seen', true)
  await mail.move(account, 'INBOX', hits.map((m) => ({ uid: m.uid, messageId: m.messageId })), { role: 'archive' })
  return messages.filter((m) => !hits.includes(m))
}

/**
 * What came in for muted conversations while Dispatch was not running; returns how many messages it took out of the inbox.
 */
export async function sweep(account: Account) {
  let count = 0
  for (const entry of muted().filter((e) => e.accountId === account.id)) {
    const found: Arrived[] = await (entry.list ? mail.inList(account, 'INBOX', entry.list) : mail.inConversation(account, 'INBOX', entry))
    count += found.length - (await muffle(account, found)).length
  }
  return count
}
