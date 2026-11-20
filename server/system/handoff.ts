import { graphMessages } from '../mail/graphmail.ts'
import { bareId, idQuery } from '../text/addresses.ts'
import * as log from '../log.ts'
import type { MailAccount } from '../mail/imap.ts'

/*
 * Handoff (macOS): offers the open conversation to the user's other devices (main.ts). Another Mac with Dispatch opens it
 * by Message-ID and account; other devices get the message's webmail page: a Gmail search by Message-ID, or Outlook's
 * webLink from Graph (needs Mail.ReadBasic, requested at sign-in, see graph.js). Other hosts have no per-message page,
 * so their mail is handed off to Dispatch only.
 */

const kept: Map<string, string | null> = new Map() // `${account id} ${Message-ID}` → Outlook's link, or null
const LARGEST = 500

/** The webmail page for the message; null when the account's host has none. */
export async function webpageOf(account: MailAccount, messageId: string | null | undefined): Promise<string | null> {
  if (!messageId) return null
  const bare = bareId(messageId)
  if (account.kind === 'google') return `https://mail.google.com/mail/u/${encodeURIComponent(account.email)}/#search/${encodeURIComponent(idQuery(bare))}`
  if (account.kind !== 'microsoft') return null
  const key = `${account.id} ${messageId}`
  if (kept.has(key)) return kept.get(key) ?? null
  let link = null
  try {
    link = (await graphMessages(account, bare, { select: 'webLink' }))[0]?.webLink ?? null
  } catch (error) {
    // Failures aren't cached; Graph may succeed next time.
    log.warn('handoff: Outlook could not say where the message is', { account: account.id, error })
    return null
  }
  if (kept.size >= LARGEST) kept.delete((kept.keys().next().value as string))
  kept.set(key, link)
  return link
}

/** The activity payload another Mac's Dispatch opens (the fields of a dispatch: link). */
export const activityOf = (account: MailAccount, messageId: string) => ({ messageId, account: account.email })
