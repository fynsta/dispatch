import { removeAccount } from './accounts/accounts.ts'
import { sharedOf } from './mail/sharedMailboxes.ts'
import * as log from './log.ts'
import * as cache from './mail/cache.ts'
import * as spotlight from './system/spotlight.ts'

export function forgetAccount(id: string): Promise<void> {
  const shared = sharedOf(id).map((sharedMailbox: { id: string }) => forgetAccount(sharedMailbox.id))
  const removed = removeAccount(id)
  log.info('accounts: removed', { account: id })
  return Promise.all([...shared, removed]).then(() => {
    cache.forget(id)
    spotlight.soon(0)
  })
}
