import { graph, graphMessages } from '../accounts/apis.js'
import { MAIL_WRITE_SCOPE } from '../accounts/graph.js'
import * as log from '../log.js'
import { folderFor } from './folders.js'

/*
 * Mail the user moves into a Microsoft account's Junk, or out of it, is told to Microsoft as junk or not, as Outlook's
 * Report does, so its filter learns. The move is IMAP's, done by outbox.js; once it is, the message is found through Graph
 * by its Message-ID and reported where it is, without Graph moving it again. Only Graph's beta has reportMessage: a
 * report that fails is logged and left, as the move stands without it. An account that hasn't allowed MAIL_WRITE_SCOPE
 * isn't asked again for an hour.
 */

const REFUSED_FOR = 3600_000
const refused = new Map() // account id → when Microsoft last refused the scope

/**
 * Reports what a move done at the server took from `from` to `to`, by the messages' Message-IDs: junk into the account's
 * Junk, not junk out of it but to Trash. Never throws.
 */
export async function reportMoved(account, from, to, messageIds) {
  if (account.kind !== 'microsoft' || account.via || from === to) return
  try {
    const [junk, trash] = await Promise.all([folderFor(account, 'spam'), folderFor(account, 'trash')])
    if (!junk) return
    if (to === junk) await report(account, messageIds, true)
    else if (from === junk && to !== trash) await report(account, messageIds, false)
  } catch (error) {
    log.warn('junk: could not report', { account: account.id, error })
  }
}

async function report(account, messageIds, junk) {
  if (refused.get(account.id) > Date.now() - REFUSED_FOR) return
  for (const messageId of messageIds.filter(Boolean)) {
    try {
      // The message moved into Junk is the one there; one taken out of it may be in any folder, as only that copy left Junk.
      const [found] = await graphMessages(account, messageId, { folder: junk ? 'junkemail' : undefined, scope: MAIL_WRITE_SCOPE })
      if (!found) {
        log.info('junk: not found to report', { account: account.id })
        continue
      }
      const body = { IsMessageMoveRequested: false, ReportAction: junk ? 'junk' : 'notJunk' }
      await graph(account, `me/messages/${encodeURIComponent(found.id)}/reportMessage`, { method: 'POST', body, scope: MAIL_WRITE_SCOPE, beta: true })
      log.info('junk: reported', { account: account.id, as: body.ReportAction })
    } catch (error) {
      if (!error.access) {
        log.warn('junk: could not report', { account: account.id, error })
        continue
      }
      refused.set(account.id, Date.now())
      log.info('junk: not allowed to report', { account: account.id })
      return
    }
  }
}

/** Forgets that the account refused, as once it signed in again and may have allowed it. */
export const forget = (accountId) => refused.delete(accountId)
