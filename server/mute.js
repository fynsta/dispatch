import { randomUUID } from 'node:crypto'
import { getAccount, muted, saveMuted } from './accounts.js'
import * as mail from './mail.js'
import * as outbox from './outbox.js'

/*
 * Muted conversations, kept in muted.json as { id, accountId, threadId, ids, subject }: `ids` are the Message-IDs its
 * messages have and answer, by which what comes in for it later is known, and `threadId` is the host's thread ID where it has one.
 * A muted mailing list is kept as { id, accountId, list, subject, threadId: null, ids: [] }, `list` its List-Id and
 * `subject` its name: all its mail is known by that.
 * Muting marks a conversation done, and what comes in for it later goes to Done too, read.
 */

const matches = (entry, { threadId, ids = [], list }) =>
  entry.list ? entry.list === list : Boolean((threadId && entry.threadId === threadId) || ids.some((id) => entry.ids.includes(id)))

/** The muted conversation or list a message belongs to, by its thread ID or the Message-IDs it has and answers, or its List-Id. */
const entryFor = (list, accountId, m) =>
  list.find((e) => e.accountId === accountId && matches(e, { threadId: m.threadId, ids: [m.messageId, ...(m.parents ?? [])].filter(Boolean), list: m.list }))

/** Whether a message belongs to a muted conversation, as muffle would take it out of the inbox. */
export const isMuted = (account, m) => Boolean(entryFor(muted(), account.id, m))

/** For the UI: which conversations are muted, by their thread IDs and Message-IDs, and which lists, by their List-Ids and names. */
export const list = () => muted().map(({ accountId, threadId, ids, list, subject }) => (list ? { accountId, threadId, ids, list, name: subject } : { accountId, threadId, ids }))

/**
 * Mutes conversations ({ items, ids, threadId, subject } each) and marks them done, offline once the server answers; returns
 * how to move them back, as `mail.move` does. With `list` ({ accountId, id, name }), mutes the list they came through
 * instead, and marks done all of its mail in the inbox too.
 */
export async function mute(threads, list) {
  if (list) return muteList(threads, list)
  const undo = []
  for (const { items, ids = [], threadId = null, subject = '' } of threads) {
    const account = getAccount(items[0].accountId)
    const conversation = { threadId, ids: [...new Set([...ids, ...items.map((i) => i.messageId)].filter(Boolean))] }
    saveMuted([...muted().filter((e) => e.accountId !== account.id || !matches(e, conversation)), { id: randomUUID(), accountId: account.id, subject, ...conversation }])
    const moved = await outbox.move(account, items[0].folder, items, { role: 'archive' })
    if (moved) undo.push(moved)
  }
  return undo
}

async function muteList(threads, { accountId, id, name }) {
  const account = getAccount(accountId)
  saveMuted([...muted().filter((e) => e.accountId !== account.id || e.list !== id), { id: randomUUID(), accountId: account.id, list: id, subject: name ?? id, threadId: null, ids: [] }])
  const undo = []
  for (const { items } of threads) {
    const moved = await outbox.move(account, items[0].folder, items, { role: 'archive' })
    if (moved) undo.push(moved)
  }
  // The rest of the list's mail in the inbox, which the server is asked for: offline, what comes in later is muted all the same.
  const taken = new Set(threads.flatMap((t) => t.items.map((i) => i.messageId)))
  const rest = await mail.inList(account, 'INBOX', id).catch(() => [])
  const more = rest.filter((m) => !taken.has(m.messageId)).map((m) => ({ accountId: account.id, folder: 'INBOX', uid: m.uid, messageId: m.messageId }))
  if (more.length) {
    const moved = await outbox.move(account, 'INBOX', more, { role: 'archive' })
    if (moved) undo.push(moved)
  }
  return undo
}

/** Unmutes conversations, named as for `mute`; with `list`, the list they came through instead. */
export function unmute(threads, list) {
  if (list) return saveMuted(muted().filter((e) => e.accountId !== list.accountId || e.list !== list.id))
  saveMuted(muted().filter((e) => !threads.some((t) => t.items[0].accountId === e.accountId && matches(e, { threadId: t.threadId, ids: [...(t.ids ?? []), ...t.items.map((i) => i.messageId)] }))))
}

/** Messages moved to the inbox by hand are wanted there: their conversations are no longer muted. */
export function forget(items) {
  const before = muted()
  const after = before.filter((e) => !items.some((i) => i.accountId === e.accountId && i.messageId && e.ids.includes(i.messageId)))
  if (after.length !== before.length) saveMuted(after)
}

/**
 * Takes the messages among `messages`, new in the inbox, that belong to muted conversations out of it, to Done and read,
 * and returns the others. Their Message-IDs join their conversation's, so that answers to them are known too.
 */
export async function muffle(account, messages) {
  const all = muted()
  const hits = messages.filter((m) => entryFor(all, account.id, m))
  if (!hits.length) return messages
  saveMuted(
    all.map((e) => {
      const more = e.list ? [] : hits.filter((m) => entryFor([e], account.id, m)).map((m) => m.messageId)
      return more.length ? { ...e, ids: [...new Set([...e.ids, ...more.filter(Boolean)])] } : e
    }),
  )
  await mail.refresh(account, 'INBOX')
  await mail.setFlag(account, 'INBOX', hits.map((m) => m.uid), '\\Seen', true)
  await mail.move(account, 'INBOX', hits.map((m) => ({ uid: m.uid, messageId: m.messageId })), { role: 'archive' })
  return messages.filter((m) => !hits.includes(m))
}

/** What came in for muted conversations while Dispatch was not running; returns how many messages it took out of the inbox. */
export async function sweep(account) {
  let count = 0
  for (const entry of muted().filter((e) => e.accountId === account.id)) {
    const found = await (entry.list ? mail.inList(account, 'INBOX', entry.list) : mail.inConversation(account, 'INBOX', entry))
    count += found.length - (await muffle(account, found)).length
  }
  return count
}
