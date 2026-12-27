import { getAccount, type Account } from '../accounts/accounts.ts'
import * as reach from '../net/reach.ts'
import { messageIdIn } from '../text/mime.ts'
import { t } from '../text/words.ts'
import * as saving from './saving.ts'
import * as cacheSources from './cacheSources.ts'
import * as cached from './cacheReading.ts'
import * as changes from './changes.ts'
import * as mailMessages from './messages.ts'
import { given, type BringAction } from './outboxActions.ts'

export const isKept = ({ accountId, folder, uid }: BringAction) => cacheSources.hasSource(accountId, folder, uid)

export const originalsOf = ({ from, messageId }: BringAction) => [...(given(from.uid) ? [{ folder: from.folder, uid: from.uid }] : []), ...cached.copiesOf(from.accountId, messageId)]

export async function upload(account: Account, action: BringAction): Promise<saving.Uploaded> {
  const raw = await original(action)
  return (action.begun && (await uploadedBefore(account, action, raw))) || saving.upload(account, action.folder, raw, action.flags, new Date(action.date))
}

// A connection lost while uploading leaves it unknown whether the server took the message. Senders choose the Message-ID, so only the same bytes are the same message.
async function uploadedBefore(account: Account, { folder, messageId }: BringAction, raw: Buffer) {
  const uid = messageId && (await changes.uidFor(account, folder, messageId))
  return uid && (await mailMessages.original(account, folder, uid))?.equals(raw) ? { uid } : null
}

async function original(action: BringAction) {
  const kept = cacheSources.keptSource(action.accountId, action.folder, action.uid)
  if (kept) return kept
  let refused: unknown
  for (const { folder, uid } of originalsOf(action)) {
    try {
      const raw = await fromSource(action, folder, uid)
      if (raw) return raw
    } catch (error) {
      if (reach.unreachable(error) || reach.refusedForNow(error)) throw error
      refused = error
    }
  }
  throw refused ?? new Error(t('This message is gone; it may have been moved.'))
}

async function fromSource({ accountId, from, messageId }: BringAction, folder: string, uid: number) {
  try {
    const account = getAccount(from.accountId)
    if (!messageId && from.uidvalidity !== (await changes.uidValidityOf(account, folder))) return null
    const raw = await mailMessages.original(account, folder, uid)
    return raw && (!messageId || messageIdIn(raw) === messageId) ? raw : null
  } catch (error) {
    if (from.accountId === accountId || !reach.unreachable(error)) throw error
    reach.wentDown(from.accountId)
    throw Object.assign(new Error((error as Error).message), { serverResponseCode: 'UNAVAILABLE' })
  }
}
