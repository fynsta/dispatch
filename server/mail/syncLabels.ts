import type { Account } from '../accounts/accounts.ts'
import { expiring } from '../expiring.ts'
import * as log from '../log.ts'
import * as categories from './categories.ts'
import * as outbox from './outbox.ts'
import { providerOf } from './providers.ts'
import { MINUTE_MS } from '../text/dates.ts'

const READ_EVERY = MINUTE_MS

const read = expiring<string, true>(READ_EVERY)

export function syncLabels(account: Account, path: string, changes: number, changed: () => void) {
  if (providerOf(account).labels !== 'categories' || outbox.labelsWaiting(account.id)) return
  if (changes) categories.copyLabelsInto(account, path)
  if (path === 'INBOX' && !read.get(account.id)) void readLabels(account, changed)
}

async function readLabels(account: Account, changed: () => void) {
  read.set(account.id, true)
  try {
    if (await categories.copyLabels(account)) changed()
    log.recovered(`categories sync ${account.id}`)
  } catch (error) {
    log.failing(`categories sync ${account.id}`, 'sync: could not read Outlook’s categories', { account: account.id, error })
  }
}
