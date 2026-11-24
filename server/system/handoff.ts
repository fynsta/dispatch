import { graphMessages } from '../mail/graphmail.ts'
import { bareId, idQuery } from '../text/addresses.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import type { MailAccount } from '../mail/imap.ts'

const kept = expiring<string, string | null>(Infinity, { most: 500 })

export async function webpageOf(account: MailAccount, messageId: string | null | undefined): Promise<string | null> {
  if (!messageId) return null
  const bare = bareId(messageId)
  if (account.kind === 'google') return `https://mail.google.com/mail/u/${encodeURIComponent(account.email)}/#search/${encodeURIComponent(idQuery(bare))}`
  if (account.kind !== 'microsoft') return null
  const key = `${account.id} ${messageId}`
  const known = kept.get(key)
  if (known !== undefined) return known
  let link = null
  try {
    link = (await graphMessages(account, bare, { select: 'webLink' }))[0]?.webLink ?? null
  } catch (error) {
    log.warn('handoff: Outlook could not say where the message is', { account: account.id, error })
    return null
  }
  kept.set(key, link)
  return link
}

export const activityOf = (account: MailAccount, messageId: string) => ({ messageId, account: account.email })
