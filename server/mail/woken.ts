import { readData, writeData } from '../files.ts'
import { DAY_MS } from '../text/dates.ts'
import type { Woken } from '../api/link.js'

// Snoozed messages that have come back, kept for two weeks so the list can show them at the top.
export const woken: () => Woken[] = (): Woken[] => readData('woken.json', [])

const same = (a: Woken) => (b: Woken) => a.accountId === b.accountId && a.folder === b.folder && a.messageId === b.messageId && a.at === b.at

/** Records `entries` (here, or as the linked Dispatch server woke them) and returns those not recorded before. */
export function addWoken(...entries: Woken[]): Woken[] {
  const since = new Date(Date.now() - 14 * DAY_MS).toISOString()
  const kept = woken().filter((w) => w.at > since)
  const added = entries.filter((entry, i) => !kept.some(same(entry)) && entries.findIndex(same(entry)) === i)
  writeData('woken.json', [...kept, ...added])
  return added
}

/** Brings a message back at the top of the folder's list now, rather than where its date would put it. */
export const wokenNow = (accountId: string, folder: string, messageId: string) => addWoken({ accountId, folder, messageId, at: new Date().toISOString() })
