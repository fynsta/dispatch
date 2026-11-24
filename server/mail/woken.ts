import { readData, writeData } from '../files.ts'
import { DAY_MS } from '../text/dates.ts'
import type { Woken } from '../api/link.js'

export const woken: () => Woken[] = (): Woken[] => readData('woken.json', [])

export function withWoke<M extends { folder: string; messageId?: string | null }>(accountId: string, messages: M[]): (M & { woke: string | null })[] {
  const at = new Map(woken().filter((w) => w.accountId === accountId).map((w) => [`${w.folder}\n${w.messageId}`, w.at]))
  return messages.map((m) => ({ ...m, woke: at.get(`${m.folder}\n${m.messageId}`) ?? null }))
}

const same =(a: Woken) => (b: Woken) => a.accountId === b.accountId && a.folder === b.folder && a.messageId === b.messageId && a.at === b.at

export function addWoken(...entries: Woken[]): Woken[] {
  const since = new Date(Date.now() - 14 * DAY_MS).toISOString()
  const kept = woken().filter((w) => w.at > since)
  const added = entries.filter((entry, i) => !kept.some(same(entry)) && entries.findIndex(same(entry)) === i)
  writeData('woken.json', [...kept, ...added])
  return added
}

export const wokenNow = (accountId: string, folder: string, messageId: string) => addWoken({ accountId, folder, messageId, at: new Date().toISOString() })
