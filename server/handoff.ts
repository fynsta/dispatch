import { graphMessages } from './accounts/apis.ts'
import * as log from './log.ts'

/*
 * Handoff, on a Mac: the conversation open in Dispatch is offered to the user's other devices (main.ts). Another Mac with
 * Dispatch opens it there, by its Message-ID and account; an iPhone, an iPad or a Mac without Dispatch gets the page that
 * shows it in the account's webmail, where there is one: Gmail's, found by its Message-ID, and Outlook's, the link Graph
 * gives the message with Mail.ReadBasic, which signing in asks for (graph.js). Other hosts have no page for one message,
 * so their mail goes only to Dispatch.
 */

const kept: Map<string, string | null> = new Map() // `${account id} ${Message-ID}` → Outlook's link, or null
const LARGEST = 500

type MailAccount = import('./mail/imap.ts').MailAccount

/**
 * The page in the account's webmail that shows the message with `messageId`; null where there is none.
 */
export async function webpageOf(account: MailAccount, messageId: string | null | undefined): Promise<string | null> {
  if (!messageId) return null
  const bare = messageId.replace(/^<|>$/g, '')
  if (account.kind === 'google') return `https://mail.google.com/mail/u/${encodeURIComponent(account.email)}/#search/rfc822msgid%3A${encodeURIComponent(bare)}`
  if (account.kind !== 'microsoft') return null
  const key = `${account.id} ${messageId}`
  if (kept.has(key)) return kept.get(key) ?? null
  let link = null
  try {
    link = (await graphMessages(account, bare, { select: 'webLink' }))[0]?.webLink ?? null
  } catch (error) {
    // Not kept: Graph may answer next time.
    log.warn('handoff: Outlook could not say where the message is', { account: account.id, error })
    return null
  }
  if (kept.size >= LARGEST) kept.delete((kept.keys().next().value as string))
  kept.set(key, link)
  return link
}

/** What the activity carries for another Mac's Dispatch to open: the dispatch: link's fields. */
export const activityOf = (account: MailAccount, messageId: string) => ({ messageId, account: account.email })
