import { listAccounts } from '../accounts/accounts.ts'
import * as cached from './cacheReading.ts'

let written: Map<string, string> | null = null

/** The people the user has written to, their names by address, taken from every account's Sent folders in the copy; worked out again after a sync changes them. */
export function writtenTo(): ReadonlyMap<string, string> {
  if (!cached.isOpen()) return new Map()
  written ??= cached.recipients(listAccounts().flatMap((account) => (cached.folderList(account.id) ?? []).filter((folder) => folder.role === 'sent').map((folder) => ({ account: account.id, path: folder.path }))))
  return written
}

/** Makes `writtenTo` work it out again on its next call, after a sync that may have brought in mail the user sent. */
export const writtenChanged = () => void (written = null)
