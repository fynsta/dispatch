import { readData, writeData } from '../files.js'

// When snoozed messages came back: [{ accountId, folder, messageId, at }], kept two weeks, so the list shows them at the top.
export const woken = () => readData('woken.json', [])

export function addWoken(entry) {
  const since = new Date(Date.now() - 14 * 24 * 3600_000).toISOString()
  writeData('woken.json', [...woken().filter((w) => w.at > since), entry])
}
