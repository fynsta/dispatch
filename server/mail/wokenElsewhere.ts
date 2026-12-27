import { copiesOf, folderList } from './cacheReading.ts'
import { addWoken } from './woken.ts'

export function addWokenElsewhere(accountId: string, messageIds: (string | null)[]) {
  const snoozed = folderList(accountId)?.byRole('snoozed')?.path
  if (!snoozed) return
  const at = new Date().toISOString()
  const back = messageIds.filter((id): id is string => copiesOf(accountId, id).some((copy) => copy.folder === snoozed))
  if (back.length) addWoken(...back.map((messageId) => ({ accountId, folder: 'INBOX', messageId, at })))
}
