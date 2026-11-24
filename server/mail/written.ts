import { listAccounts } from '../accounts/accounts.ts'
import * as cached from './cacheReading.ts'

let written: Map<string, string> | null = null

export function writtenTo(): ReadonlyMap<string, string> {
  if (!cached.isOpen()) return new Map()
  written ??= cached.recipients(listAccounts().flatMap((account) => (cached.folderList(account.id) ?? []).filter((folder) => folder.role === 'sent').map((folder) => ({ account: account.id, path: folder.path }))))
  return written
}

export const writtenChanged = () => void (written = null)
