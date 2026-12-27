import { Splitter } from '@zone-eu/mailsplit'
import libmime from 'libmime'
import type { FetchMessageObject } from 'imapflow'
import type { Item, Resaved } from '../api/mail.ts'
import { refusal } from '../refusal.ts'
import { messageIdIn } from '../text/mime.ts'
import { size } from '../text/sizes.ts'
import { locale, t } from '../text/words.ts'
import { answered, catchUpTo, uidFor } from './changes.ts'
import { mayIn } from './foldernames.ts'
import { destinationFor, folderFor, knownFolders, noFolder } from './folders.ts'
import { fetchUid, inMailbox, type MailAccount } from './imap.ts'
import { fileOf, filePartsIn, partNumberOf, type Part } from './messages.ts'
import * as outbox from './outbox.ts'
import { labelsAreFolders } from './providers.ts'
import { saveInto } from './saving.ts'
import * as watch from './watch.ts'

const WHOLE = { source: true, flags: true, internalDate: true, labels: true, bodyStructure: true } as const
const SEALED = /^(multipart\/(signed|encrypted)|application\/(x-)?pkcs7-mime)$/

const cannot = () => refusal(409, t('This file can’t be deleted from its message.'))
const isGone = () => refusal(404, t('This message is gone; it may have been moved.'))

function placeholderFor(part: Part) {
  const file = fileOf(part)
  const filename = t('{name} (deleted).txt', { name: file.name })
  const text = t('“{name}” ({size}) was deleted.', { name: file.name, size: size(file.size, { t, locale }) })
  const lines = Buffer.from(text).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n')
  return {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Transfer-Encoding': 'base64',
      'Content-Disposition': libmime.buildHeaderValue({ value: 'attachment', params: { filename } }),
    },
    body: Buffer.from(lines),
  }
}

export async function withPlaceholders(raw: Buffer, parts: Part[]): Promise<Buffer> {
  const left = new Map(parts.map((part) => [part.part ?? '1', placeholderFor(part)]))
  const pieces: Buffer[] = []
  let replacing = false
  const splitter = new Splitter()
  splitter.end(raw)
  for await (const chunk of splitter) {
    if (chunk.type !== 'node') {
      if (!(replacing && chunk.type === 'body')) pieces.push(chunk.value)
      continue
    }
    if (SEALED.test(chunk.contentType || '')) throw refusal(409, t('This message is signed or encrypted, so its files can’t be deleted.'))
    const number = partNumberOf(chunk) || (chunk.multipart ? '' : '1')
    const placeholder = left.get(number)
    replacing = left.delete(number)
    if (placeholder && chunk.headers) for (const [name, value] of Object.entries(placeholder.headers)) chunk.headers.update(name, value)
    pieces.push(chunk.getHeaders(), ...(placeholder ? [placeholder.body] : []))
  }
  if (left.size) throw cannot()
  return Buffer.concat(pieces)
}

const placeOf = ({ accountId, folder, uid }: Omit<Item, 'messageId'>) => `${accountId}\n${folder}\n${uid}`
const nowAt: Map<string, Item> = new Map()

function current(item: Item): Item {
  const next = nowAt.get(placeOf(item))
  return next ? current(next) : item
}

const turns: Map<string, Promise<unknown>> = new Map()

function inTurn<T>(account: MailAccount, work: () => Promise<T>): Promise<T> {
  const turn = (turns.get(account.id) ?? Promise.resolve()).then(work)
  turns.set(account.id, turn.catch(() => {}))
  return turn
}

export const deleteFiles = (account: MailAccount, item: Item, at: number[]): Promise<Resaved> =>
  inTurn(account, async () => {
    const { folder, uid, messageId } = await onServer(account, current(item))
    await refuseWhereKept(account, folder)
    const found = await inMailbox(account, folder, (client) => fetchUid(client, uid, WHOLE))
    if (!found?.source) throw isGone()
    const files = filePartsIn(found.bodyStructure)
    if (!at.length || at.some((i) => !files[i])) throw cannot()
    const raw = await withPlaceholders(found.source, at.map((i) => files[i]))
    const copy = await saveBeside(account, { folder, uid }, raw, found)
    try {
      await keepLabels(account, copy, found.labels)
      const original = await trash(account, { folder, uid, messageId })
      if (!original) throw cannot()
      nowAt.set(placeOf({ ...item, folder, uid }), copy)
      return { original, copy }
    } catch (error) {
      await trash(account, copy)
      throw error
    }
  })

const trash = (account: MailAccount, { folder, uid, messageId }: Omit<Item, 'accountId'>) => outbox.move(account, folder, [{ uid, messageId }], { role: 'trash' })

export const undeleteFiles = (account: MailAccount, { original, copy }: Resaved): Promise<void> =>
  inTurn(account, async () => {
    const replaced = current(copy)
    const restored = await outbox.restore(account, original)
    if (!restored) throw refusal(409, t('That can’t be undone.'))
    for (const back of restored) {
      if (!back.was) continue
      const was = { accountId: account.id, folder: original.to, uid: back.was }
      nowAt.delete(placeOf(was))
      if (back.uid && back.uid !== back.was) nowAt.set(placeOf(was), { ...was, uid: back.uid, messageId: copy.messageId })
    }
    await trash(account, replaced)
  })

async function onServer(account: MailAccount, item: Item): Promise<Item> {
  if (item.uid > 0) return item
  await outbox.ready(account.id)
  const uid = item.messageId && (await uidFor(account, item.folder, item.messageId))
  if (!uid) throw isGone()
  return { ...item, uid }
}

async function refuseWhereKept(account: MailAccount, path: string) {
  const folder = (await knownFolders(account)).at(path)
  if (folder && !(mayIn(folder, 'move') && mayIn(folder, 'insert'))) throw refusal(403, t('You may read mail in {folder}, but not move or delete it.', { folder: folder.name }))
  const trash = await destinationFor(account, path, 'trash')
  if (!trash) throw noFolder(account, 'trash')
  if (trash === path) throw refusal(409, t('Files of mail in Trash or Spam can’t be deleted on their own.'))
}

async function saveBeside(account: MailAccount, original: { folder: string; uid: number }, raw: Buffer, { flags, internalDate, labels = new Set() }: Pick<FetchMessageObject, 'flags' | 'internalDate' | 'labels'>): Promise<Item> {
  const sent = labels.has('\\Sent') ? await folderFor(account, 'sent') : undefined
  const folder = sent ?? original.folder
  const messageId = messageIdIn(raw)
  const arrives = messageId && (folder === 'INBOX' || labels.has('\\Inbox'))
  if (arrives) watch.expect(account.id, messageId)
  try {
    const { uid } = await saveInto(account, folder, raw, [...(flags ?? [])].filter((flag) => flag !== '\\Recent'), internalDate)
    if (!uid || (folder === original.folder && uid === original.uid)) throw refusal(502, t('The server refused to save the message.'))
    return { accountId: account.id, folder, uid, messageId }
  } catch (error) {
    if (arrives) watch.unexpect(account.id, messageId)
    throw error
  }
}

async function keepLabels(account: MailAccount, { folder, uid }: Item, labels = new Set<string>()) {
  const others = [...labels].filter((label) => !['\\Sent', '\\Draft'].includes(label))
  if (!labelsAreFolders(account) || !others.length) return
  await inMailbox(account, folder, async (client) => {
    await catchUpTo(client, folder, [uid])
    answered(client, await client.messageFlagsAdd(String(uid), others, { uid: true, useLabels: true }))
  })
}
