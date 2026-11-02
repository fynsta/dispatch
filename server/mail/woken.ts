import { readData, writeData } from '../files.ts'

export type Woken = { accountId: string; folder: string; messageId: string; at: string }

// Snoozed messages that have come back, kept for two weeks so the list can show them at the top.
export const woken: () => Woken[] = (): Woken[] => readData('woken.json', [])

export function addWoken(entry: Woken) {
  const since = new Date(Date.now() - 14 * 24 * 3600_000).toISOString()
  writeData('woken.json', [...woken().filter((w) => w.at > since), entry])
}
