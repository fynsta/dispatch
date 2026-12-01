import { onForget, onSignedInAgain } from '../forget.ts'
import * as reach from '../net/reach.ts'
import { folderCache, graphFailedAt, notMail } from './folders.ts'
import { clients, disconnect, imap, logOut, type MailAccount } from './imap.ts'
import { answered } from './changes.ts'
import { forgetCorrespondents } from './correspondents.ts'
import { unwatch, unwatchAll } from './watch.ts'

export async function reconnect(account: MailAccount) {
  const from = Date.now()
  try {
    // NOOP succeeds regardless; STATUS returns false when the server can't be reached.
    const client = await imap(account)
    answered(client, await client.status('INBOX', { messages: true }))
  } catch (error) {
    reach.missed(account.id, error, from)
    throw error
  }
  reach.cameBack(account.id)
}

export async function forget(id: string) {
  folderCache.delete(id)
  graphFailedAt.delete(id)
  notMail.delete(id)
  forgetCorrespondents(id)
  unwatch(id)
  await disconnect(id)
}
onForget(forget)
onSignedInAgain(forget)

export async function closeAll() {
  const shared = [...clients.values()]
  clients.clear()
  unwatchAll()
  await Promise.all(shared.map((pending) => pending.then(logOut, () => {})))
}
