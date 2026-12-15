import { graph } from '../accounts/apis.ts'
import { graphMessages } from './graphmail.ts'
import { MAIL_WRITE_SCOPE } from '../accounts/graph.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import * as log from '../log.ts'
import { folderFor } from './folders.ts'
import { providerOf } from './providers.ts'
import type { Account } from '../accounts/accounts.ts'
import { HOUR_MS } from '../text/dates.ts'

const REFUSED_FOR = HOUR_MS
const refused: Map<string, number> = new Map()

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

export const forget = (accountId: string) => void refused.delete(accountId)
onForget(forget)
onSignedInAgain(forget)
