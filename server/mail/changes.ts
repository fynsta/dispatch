import * as cache from './cache.ts'
import * as cachedLabels from './cacheLabels.ts'
import * as log from '../log.ts'
import { anyOf } from './criteria.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { destinationFor, folderFor, roleOf } from './folders.ts'
import { about, expand, inMailbox, opened, pack, type MailAccount } from './imap.ts'
import { labelsAreFolders } from './providers.ts'
import type { ImapFlow, SearchObject } from 'imapflow'
import type { Moved } from '../api/mail.ts'
import type { To } from './outboxActions.ts'
import * as cacheGmail from './cacheGmail.ts'

// A message the watcher connection saw arrive isn't visible on this connection until a NOOP.
export const refresh = (account: MailAccount, path: string) => inMailbox(account, path, (client) => client.noop())

export async function setFlag(account: MailAccount, path: string, uids: number[], flag: string, value: boolean) {
  await inMailbox(account, path, async (client) => {
    await catchUpTo(client, path, uids)
    return answered(client, await (value ? client.messageFlagsAdd(pack(uids), [flag], { uid: true }) : client.messageFlagsRemove(pack(uids), [flag], { uid: true })))
  })
  cache.setFlag(account.id, path, uids.map(Number), flag, value)
}

export async function move(account: MailAccount, path: string, messages: { uid: number; messageId?: string | null }[], to: To): Promise<Moved | null> {
  // Gmail has no Archive folder: moving to All Mail removes the Inbox label, which is how Gmail archives.
  const destination = to.path ?? (await destinationFor(account, path, to.role as string))
  const uids = pack(messages.map((m) => m.uid))
  return inMailbox(account, path, async (client) => {
    await catchUpTo(client, path, messages.map((m) => m.uid))
    if (destination === path) {
      if (to.role === 'trash') {
        await expunge(client, messages.map((m) => m.uid))
        cache.remove(account.id, path, messages.map((m) => m.uid))
      }
      return null
    }
    const { uidMap } = await moveOn(client, uids, destination)
    // Hosts without UIDPLUS don't report where the messages went.
    const moved = messages.map((m) => ({ was: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId ?? null }))
    cache.copy(account.id, path, destination, moved.map((m) => ({ from: m.was, to: m.uid })))
    return { accountId: account.id, from: destination, to: path, messages: moved }
  })
}

export async function emptyFolder(account: MailAccount, path: string) {
  return inMailbox(account, path, async (client) => {
    const uids = (await client.search({ all: true }, { uid: true })) || []
    if (uids.length) await expunge(client, uids)
    cache.remove(account.id, path, uids)
    return uids.length
  })
}

export async function label(account: MailAccount, conversations: { threadId?: string | null; ids?: string[] }[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }) {
  if (!labelsAreFolders(account)) throw new Error(t('{account} has folders, not labels.', { account: accountName(account) }))
  const all = await folderFor(account, 'all')
  if (!all) throw new Error(t('{account} has no All Mail.', { account: accountName(account) }))
  await inMailbox(account, all, async (client) => {
    const uids: number[] = []
    for (const { threadId, ids = [] } of conversations) {
      const byId = ids.filter(Boolean).map((messageId): SearchObject => {
        const emailId = gmailIdOf(account, messageId)
        return emailId ? { emailId } : { header: { 'message-id': messageId } }
      })
      const query = anyOf([...(threadId ? [{ threadId }] : []), ...byId])
      if (query) uids.push(...((await client.search(query, { uid: true })) || []))
    }
    if (!uids.length) return
    await catchUpTo(client, all, uids)
    if (add.length) answered(client, await client.messageFlagsAdd(pack(uids), add, { uid: true, useLabels: true }))
    if (remove.length) answered(client, await client.messageFlagsRemove(pack(uids), remove, { uid: true, useLabels: true }))
  })
  cachedLabels.label(account.id, conversations, { add, remove })
  cachedLabels.leaveLabelFolders(account.id, conversations, remove)
}

async function labelOf(account: MailAccount, path: string) {
  if (!labelsAreFolders(account)) return null
  const role = await roleOf(account, path)
  return role === 'inbox' ? '\\Inbox' : role === null ? path : null
}

export async function restore(account: MailAccount, { from, to, messages }: Omit<Moved, 'accountId'>) {
  const label = from === (await folderFor(account, 'all')) ? await labelOf(account, to) : null
  const restored = await inMailbox(account, from, async (client): Promise<{ was: number; from: number; uid?: number; messageId: string | null }[]> => {
    const located = await Promise.all(messages.map(async (m) => ({ ...m, uid: m.uid ?? (await uidOf(account, client, m.messageId)) })))
    const present = located.filter((m): m is typeof m & { uid: number } => Boolean(m.uid))
    if (!present.length) return []
    await catchUpTo(client, from, present.map((m) => m.uid))
    const uids = pack(present.map((m) => m.uid))
    if (label) {
      answered(client, await client.messageFlagsAdd(uids, [label], { uid: true, useLabels: true }))
      return present.map((m) => ({ was: m.was, from: m.uid, messageId: m.messageId }))
    }
    const { uidMap } = await moveOn(client, uids, to)
    return present.map((m) => ({ was: m.was, from: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId }))
  })
  if (restored.some((m) => !m.uid)) {
    await inMailbox(account, to, async (client) => {
      for (const m of restored) m.uid ??= await uidOf(account, client, m.messageId)
    }).catch((error) => log.warn('imap: could not find messages moved back', { ...about(account), error }))
  }
  cache.copy(account.id, from, to, restored.map((m) => ({ from: m.from, to: m.uid })), { keep: Boolean(label) })
  return restored.map(({ was, uid }) => ({ was, uid: uid ?? null }))
}

// For a message it hasn't announced to this connection, a server (Gmail, Dovecot) answers OK to an action and does nothing; selecting the folder again announces everything.
export async function catchUpTo(client: ImapFlow, path: string, uids: (number | string)[]) {
  if (!uids.length) return
  if (Math.max(...uids.map(Number)) < opened(client).uidNext) return
  await client.mailboxClose()
  await client.mailboxOpen(path)
}

// Without MOVE it copies and expunges itself: ImapFlow's EXPUNGE could remove other messages marked \Deleted.
async function moveOn(client: ImapFlow, uids: string, destination: string): Promise<{ uidMap?: Map<number, number> }> {
  const refused = () => new Error(t('The server refused to move the messages.'))
  if (has(client, 'MOVE')) {
    const result = answered(client, await client.messageMove(uids, destination, { uid: true }))
    if (result === false) throw refused()
    return result ?? {}
  }
  const copied = answered(client, await client.messageCopy(uids, destination, { uid: true }))
  if (!copied) throw refused()
  await expunge(client, uids)
  return copied
}

export async function expunge(client: ImapFlow, uids: string | number[]) {
  const refused = () => new Error(t('The server refused to delete the messages.'))
  if (has(client, 'UIDPLUS')) {
    if (answered(client, await client.messageDelete(typeof uids === 'string' ? uids : pack(uids), { uid: true })) === false) throw refused()
    return
  }
  const ours = new Set(typeof uids === 'string' ? expand(uids) : uids.map(Number))
  const others = ((await client.search({ deleted: true }, { uid: true })) || []).filter((uid) => !ours.has(uid))
  if (others.length && answered(client, await client.messageFlagsRemove(pack(others), ['\\Deleted'], { uid: true })) === false) throw refused()
  try {
    if (answered(client, await client.messageDelete(pack([...ours]), { uid: true })) === false) throw refused()
  } finally {
    if (others.length && client.usable) await client.messageFlagsAdd(pack(others), ['\\Deleted'], { uid: true }).catch(() => {})
  }
}

const has = (client: ImapFlow, name: string) => client.capabilities.has(name) || Boolean(client.enabled?.has('IMAP4REV2'))

// ImapFlow returns false for a failed command, including one whose connection dropped.
export function answered<T>(client: ImapFlow, result: T) {
  if (result === false && !client.usable) throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' })
  return result
}

export const uidValidityOf = (account: MailAccount, path: string) => inMailbox(account, path, async (client) => String(opened(client).uidValidity))

export const uidFor = (account: MailAccount, path: string, messageId: string) => inMailbox(account, path, (client) => uidOf(account, client, messageId))

function gmailIdOf(account: MailAccount, messageId: string | null | undefined) {
  if (!labelsAreFolders(account)) return undefined
  return cacheGmail.emailIdOf(account.id, { messageId }) ?? undefined
}

// Gmail finds a message by its Gmail ID at once, but a Message-ID search answers late for new mail.
export async function uidOf(account: MailAccount, client: ImapFlow, messageId: string | null | undefined) {
  const emailId = gmailIdOf(account, messageId)
  if (!messageId && !emailId) return undefined
  const uids = (await client.search(emailId ? { emailId } : { header: { 'message-id': messageId as string } }, { uid: true })) || []
  return uids.at(-1)
}

export async function sentToInbox(account: MailAccount, messageId: string | null | undefined) {
  const sent = await folderFor(account, 'sent')
  if (!sent || !messageId) return false
  const found = await inMailbox(account, sent, async (client) => {
    const uid = await uidOf(account, client, messageId)
    if (!uid) return false
    if (labelsAreFolders(account)) await client.messageFlagsAdd(String(uid), ['\\Inbox'], { uid: true, useLabels: true })
    else await client.messageCopy(String(uid), 'INBOX', { uid: true })
    return true
  })
  if (!found) return false
  await inMailbox(account, 'INBOX', async (client) => {
    await client.noop()
    const uid = await uidOf(account, client, messageId)
    if (uid) await client.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true })
  })
  return true
}
