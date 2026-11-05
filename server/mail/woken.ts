import { readData, writeData } from '../files.ts'
import * as cache from './cache.ts'
import type { Woken } from '../api/link.js'

// Snoozed messages that have come back, kept for two weeks so the list can show them at the top.
export const woken: () => Woken[] = (): Woken[] => readData('woken.json', [])

const same = (a: Woken) => (b: Woken) => a.accountId === b.accountId && a.folder === b.folder && a.messageId === b.messageId && a.at === b.at

/** Records `entries` (here, or as the linked Dispatch server woke them) and returns those not recorded before. */
export function addWoken(...entries: Woken[]): Woken[] {
  const since = new Date(Date.now() - 14 * 24 * 3600_000).toISOString()
  const kept = woken().filter((w) => w.at > since)
  const added = entries.filter((entry, i) => !kept.some(same(entry)) && entries.findIndex(same(entry)) === i)
  writeData('woken.json', [...kept, ...added])
  return added
}

/**
 * Records as woken now the messages just come into the inbox that the cache still has in the account's Snoozed folder:
 * another app woke them, as Outlook does with what was snoozed there.
 */
export function wokenElsewhere(accountId: string, messageIds: (string | null)[]) {
  const snoozed = cache.folderList(accountId)?.find((f) => f.role === 'snoozed')?.path
  if (!snoozed) return
  const at = new Date().toISOString()
  const back = messageIds.filter((id): id is string => cache.copiesOf(accountId, id).some((copy) => copy.folder === snoozed))
  if (back.length) addWoken(...back.map((messageId) => ({ accountId, folder: 'INBOX', messageId, at })))
}
