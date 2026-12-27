import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as log from '../log.ts'
import { answered, uidOf } from './changes.ts'
import { SUMMARY } from './finding.ts'
import { about, imap, inMailbox, opened, type MailAccount } from './imap.ts'
import { summaries } from './messages.ts'
import { messageIdIn } from '../text/mime.ts'
import { t } from '../text/words.ts'

export type Uploaded = { uid?: number; uidValidity?: bigint }

export async function saveInto(account: MailAccount, folder: string, raw: Buffer, flags: string[], date?: Date | string): Promise<Uploaded> {
  const uploaded = await upload(account, folder, raw, flags, date)
  await keepInCopy(account, folder, uploaded)
  return uploaded
}

export async function upload(account: MailAccount, folder: string, raw: Buffer, flags: string[], date?: Date | string): Promise<Uploaded> {
  const client = await imap(account)
  const saved = answered(client, await client.append(folder, raw, flags, date))
  if (!saved) throw new Error(t('The server refused to save the message.'))
  if (saved.uid) return saved
  return newestWithItsId(account, folder, raw).catch((error) => (log.warn('saving: could not find the message saved', { ...about(account), error }), {}))
}

// A host without UIDPLUS doesn't report the UID it assigned; the message is the newest with its Message-ID.
async function newestWithItsId(account: MailAccount, folder: string, raw: Buffer): Promise<Uploaded> {
  const messageId = messageIdIn(raw)
  if (!messageId) return {}
  return inMailbox(account, folder, async (client) => {
    await client.noop()
    return { uid: await uidOf(account, client, messageId), uidValidity: opened(client).uidValidity }
  })
}

export async function keepInCopy(account: MailAccount, folder: string, { uid, uidValidity }: Uploaded) {
  const kept = cached.folder(account.id, folder)
  if (!uid || !kept?.complete || (uidValidity && kept.uidvalidity !== String(uidValidity))) return
  await fetchInto(account, folder, uid).catch((error) => log.warn('saving: could not keep the message in the copy', { ...about(account), error }))
}

export async function fetchInto(account: MailAccount, folder: string, uid: number) {
  const fetched = await inMailbox(account, folder, (client) => client.fetchAll(String(uid), SUMMARY, { uid: true }))
  cache.put(account.id, folder, await summaries(account, folder, fetched, { full: true }))
}
