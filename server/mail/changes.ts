import * as cache from './cache.ts'
import * as cachedLabels from './cacheLabels.ts'
import * as log from '../log.ts'
import { anyOf } from './criteria.ts'
import { t } from '../text/words.ts'
import { refusedForNow } from '../net/reach.ts'
import { accountName } from '../accounts/names.ts'
import { destinationFor, folderFor, roleOf } from './folders.ts'
import { about, inMailbox, opened, pack, type MailAccount } from './imap.ts'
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
    if (keepsFlag(client, flag)) await store(client, value ? 'messageFlagsAdd' : 'messageFlagsRemove', uids, [flag])
  })
  cache.setFlag(account.id, path, uids.map(Number), flag, value)
}

function keepsFlag(client: ImapFlow, flag: string) {
  const kept = opened(client).permanentFlags
  return flag.startsWith('\\') || !kept || kept.has('\\*') || kept.has(flag)
}

const store = (client: ImapFlow, change: 'messageFlagsAdd' | 'messageFlagsRemove', uids: number[], flags: string[], options: { useLabels?: boolean } = {}) =>
  granted(client, t('The server refused to change the messages.'), () => client[change](pack(uids), flags, { uid: true, ...options }))

export async function move(account: MailAccount, path: string, messages: { uid: number; messageId?: string | null }[], to: To): Promise<Moved | null> {
  // Gmail has no Archive folder: moving to All Mail removes the Inbox label, which is how Gmail archives.
  const destination = to.path ?? (await destinationFor(account, path, to.role as string))
  const uids = messages.map((m) => m.uid)
  if (destination === path) {
    if (to.role === 'trash') await deleteForGood(account, path, uids)
    return null
  }
  return inMailbox(account, path, async (client) => {
    await catchUpTo(client, path, uids)
    const { uidMap } = await moveOn(client, uids, destination)
    // Hosts without UIDPLUS don't report where the messages went.
    const moved = messages.map((m) => ({ was: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId ?? null }))
    cache.copy(account.id, path, destination, moved.map((m) => ({ from: m.was, to: m.uid })))
    return { accountId: account.id, from: destination, to: path, messages: moved }
  })
}

export async function deleteForGood(account: MailAccount, path: string, uids: number[]) {
  if (!uids.length) return
  await inMailbox(account, path, async (client) => {
    await catchUpTo(client, path, uids)
    await expunge(client, uids)
  })
  cache.remove(account.id, path, uids)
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
      if (query) uids.push(...(await uidsOf(client, query)))
    }
    if (!uids.length) return
    await catchUpTo(client, all, uids)
    if (add.length) await store(client, 'messageFlagsAdd', uids, add, { useLabels: true })
    if (remove.length) await store(client, 'messageFlagsRemove', uids, remove, { useLabels: true })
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
    const present: { was: number; uid: number; messageId: string | null }[] = []
    for (const { was, uid, messageId } of messages) {
      const now = uid ?? (await uidOf(account, client, messageId))
      if (now) present.push({ was, uid: now, messageId })
    }
    if (!present.length) return []
    const uids = present.map((m) => m.uid)
    await catchUpTo(client, from, uids)
    if (label) {
      await store(client, 'messageFlagsAdd', uids, [label], { useLabels: true })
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
async function moveOn(client: ImapFlow, uids: number[], destination: string): Promise<{ uidMap?: Map<number, number> }> {
  const refusal = t('The server refused to move the messages.')
  if (has(client, 'MOVE')) return granted(client, refusal, () => client.messageMove(pack(uids), destination, { uid: true }))
  const copied = await granted(client, refusal, () => client.messageCopy(pack(uids), destination, { uid: true }))
  await expunge(client, uids).catch(neverAgain)
  return copied
}

function neverAgain(error: Error): never {
  throw refusedForNow(error) ? new Error(error.message, { cause: error }) : error
}

export async function expunge(client: ImapFlow, uids: number[]) {
  const remove = () => granted(client, t('The server refused to delete the messages.'), () => client.messageDelete(pack(uids), { uid: true }))
  if (has(client, 'UIDPLUS')) return void (await remove())
  const ours = new Set(uids)
  const others = (await uidsOf(client, { deleted: true })).filter((uid) => !ours.has(uid))
  if (others.length) await store(client, 'messageFlagsRemove', others, ['\\Deleted'])
  try {
    await remove()
  } finally {
    if (others.length && client.usable) await store(client, 'messageFlagsAdd', others, ['\\Deleted']).catch(() => {})
  }
}

const has = (client: ImapFlow, name: string) => client.capabilities.has(name) || Boolean(client.enabled?.has('IMAP4REV2'))

// ImapFlow returns false for a failed command, including one whose connection dropped.
export function answered<T>(client: ImapFlow, result: T) {
  if (result === false && !client.usable) throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' })
  return result
}

// ImapFlow returns false for a command the server refused and keeps the server's reason to its log.
async function granted<T>(client: ImapFlow, refusal: string, ask: () => Promise<T>) {
  const commands = client as ImapFlow & { exec(...command: unknown[]): Promise<unknown> }
  const { exec } = commands
  let why: { responseText?: string; serverResponseCode?: string } = {}
  commands.exec = (...command) => exec.apply(client, command).catch((error) => Promise.reject((why = error)))
  try {
    const result = answered(client, (await ask()) || false)
    if (result === false) throw Object.assign(new Error(refusal), { responseText: why.responseText, serverResponseCode: why.serverResponseCode })
    return result as Exclude<NonNullable<T>, false>
  } finally {
    commands.exec = exec
  }
}

const uidsOf = (client: ImapFlow, query: SearchObject) => granted(client, t('The server refused to search the folder.'), () => client.search(query, { uid: true }))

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
  return (await uidsOf(client, emailId ? { emailId } : { header: { 'message-id': messageId as string } })).at(-1)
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
