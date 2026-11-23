import { graph } from '../accounts/apis.ts'
import { graphMessages } from './graphmail.ts'
import { MAIL_WRITE_SCOPE } from '../accounts/graph.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import * as log from '../log.ts'
import { folderFor } from './folders.ts'
import { providerOf } from './providers.ts'
import type { Account } from '../accounts/accounts.ts'

/*
 * Reports mail moved into or out of a Microsoft account's Junk as junk or not junk, matching Outlook's Report button,
 * which trains Microsoft's junk filter. The move itself is done over IMAP by outbox.ts; afterwards the message is found
 * through Graph by Message-ID and reported in place (IsMessageMoveRequested: false). reportMessage exists only in Graph's
 * beta; a failed report is logged and the move stands. An account that hasn't granted MAIL_WRITE_SCOPE isn't asked again
 * for an hour.
 */

const REFUSED_FOR = 3600_000
const refused: Map<string, number> = new Map() // account id → when Microsoft last refused the scope

/**
 * Reports a server-side move from `from` to `to` by Message-ID: into Junk is junk, out of Junk (except to Trash) is not
 * junk. Never throws.
 */
export async function reportMoved(account: Account, from: string, to: string, messageIds: (string | null | undefined)[]) {
  if (!providerOf(account).reportsJunk || from === to) return
  try {
    const [junk, trash] = await Promise.all([folderFor(account, 'spam'), folderFor(account, 'trash')])
    if (!junk) return
    if (to === junk) await report(account, messageIds, true)
    else if (from === junk && to !== trash) await report(account, messageIds, false)
  } catch (error) {
    log.warn('junk: could not report', { account: account.id, error })
  }
}

async function report(account: Account, messageIds: (string | null | undefined)[], junk: boolean) {
  if ((refused.get(account.id) ?? 0) > Date.now() - REFUSED_FOR) return
  for (const messageId of (messageIds.filter(Boolean) as string[])) {
    try {
      // A message moved into Junk is searched in Junk; one moved out may now be in any folder.
      const [found] = await graphMessages(account, messageId, { folder: junk ? 'junkemail' : undefined, scope: MAIL_WRITE_SCOPE })
      if (!found) {
        log.info('junk: not found to report', { account: account.id })
        continue
      }
      const body = { IsMessageMoveRequested: false, ReportAction: junk ? 'junk' : 'notJunk' }
      await graph(account, `me/messages/${encodeURIComponent(found.id)}/reportMessage`, { method: 'POST', body, scope: MAIL_WRITE_SCOPE, beta: true })
      log.info('junk: reported', { account: account.id, as: body.ReportAction })
    } catch (error) {
      if (!((error as { access?: string }).access)) {
        log.warn('junk: could not report', { account: account.id, error })
        continue
      }
      refused.set(account.id, Date.now())
      log.info('junk: not allowed to report', { account: account.id })
      return
    }
  }
}

/** Clears the refusal, as the account may have granted the scope since. */
export const forget = (accountId: string) => void refused.delete(accountId)
onForget(forget)
onSignedInAgain(forget)
