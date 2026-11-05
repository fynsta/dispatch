import { listAccounts } from '../accounts/accounts.ts'
import * as cache from './cache.ts'

let written: Set<string> | null = null

/** The addresses the user has written to, taken from every account's Sent folders in the copy; worked out again after a sync changes them. */
export function writtenTo() {
  if (!cache.isOpen()) return new Set<string>()
  written ??= cache.recipients(listAccounts().flatMap((account) => (cache.folderList(account.id) ?? []).filter((folder) => folder.role === 'sent').map((folder) => ({ account: account.id, path: folder.path }))))
  return written
}

/** Makes `writtenTo` work it out again on its next call, after a sync that may have brought in mail the user sent. */
export const writtenChanged = () => void (written = null)
