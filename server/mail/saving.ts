import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as log from '../log.ts'
import { uidOf } from './changes.ts'
import { SUMMARY } from './finding.ts'
import { about, imap, inMailbox, opened, type MailAccount } from './imap.ts'
import { summaries } from './messages.ts'
import { messageIdIn } from '../text/mime.ts'
import { t } from '../text/words.ts'

export async function saveInto(account: MailAccount, folder: string, raw: Buffer, flags: string[], date?: Date | string): Promise<{ uid?: number; uidValidity?: bigint }> {
  const saved = await (await imap(account)).append(folder, raw, flags, date)
  if (!saved) throw new Error(t('The server refused to save the message.'))
  const { uid, uidValidity } = saved.uid ? saved : await newestWithItsId(account, folder, raw)
  if (uid) await keepInCopy(account, folder, uid, uidValidity).catch((error) => log.warn('saving: could not keep the message in the copy', { ...about(account), error }))
  return { uid, uidValidity }
}

// A host without UIDPLUS doesn't report the UID it assigned; the message is the newest with its Message-ID.
async function newestWithItsId(account: MailAccount, folder: string, raw: Buffer): Promise<{ uid?: number; uidValidity?: bigint }> {
  const messageId = messageIdIn(raw)
  if (!messageId) return {}
  return inMailbox(account, folder, async (client) => {
    await client.noop()
    return { uid: await uidOf(account, client, messageId), uidValidity: opened(client).uidValidity }
  })
}

async function keepInCopy(account: MailAccount, folder: string, uid: number, uidValidity: bigint | undefined) {
  const kept = cached.folder(account.id, folder)
  if (!kept?.complete || (uidValidity && kept.uidvalidity !== String(uidValidity))) return
  const fetched = await inMailbox(account, folder, (client) => client.fetchAll(String(uid), SUMMARY, { uid: true }))
  cache.put(account.id, folder, await summaries(account, folder, fetched, { full: true }))
}
