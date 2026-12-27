import { imap, type MailAccount } from './imap.ts'
import type { Storage } from '../api/accounts.ts'

export async function storageOf(account: MailAccount): Promise<Storage | null> {
  const client = await imap(account)
  const quota = await client.getQuota('INBOX')
  const storage = quota ? quota.storage : undefined
  return storage?.limit ? { used: storage.usage ?? 0, limit: storage.limit } : null
}
