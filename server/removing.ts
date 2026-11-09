import { removeAccount } from './accounts/accounts.ts'
import { sharedOf } from './mail/sharedMailboxes.ts'
import * as log from './log.ts'
import * as cache from './mail/cache.ts'
import * as spotlight from './system/spotlight.ts'

/**
 * Removes an account and its shared mailboxes (see COPY-FIRST.md). At once it leaves the settings, and what modules keep
 * of it on this Mac goes (forget.ts); then its connections and syncs stop, and only then its mail copy goes, which a
 * sync or the inbox's watcher would otherwise put back. The promise resolves once all of it is done.
 */
export function forgetAccount(id: string): Promise<void> {
  const shared = sharedOf(id).map((sharedMailbox: { id: string }) => forgetAccount(sharedMailbox.id))
  const removed = removeAccount(id)
  log.info('accounts: removed', { account: id })
  return Promise.all([...shared, removed]).then(() => {
    cache.forget(id)
    spotlight.soon(0)
  })
}
