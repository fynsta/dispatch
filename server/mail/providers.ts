import type { Audience } from '../api/mail.js'
import { phrase } from '../text/i18n.ts'

/** Largest message the Gmail API takes (also Exchange Online's default), measured as encoded for sending. */
export const PROVIDER_LARGEST = 35 * 1024 * 1024

/*
 * What sets one kind of mail account apart from another: Gmail, Microsoft (a shared mailbox of it apart), or any other
 * IMAP host. `providerOf` chooses it once for an account; a module that works differently by provider keeps its ways in
 * a table keyed by what the provider says (`sends`, `keeper.where`), as calendar/sources.ts does for calendars. The
 * window asks it too, rather than an account's kind.
 */
export type MailProvider = {
  /** How Dispatch names the host to the user; null names it by its server's address. */
  host: string | null
  /**
   * Gmail's labels in place of folders: every message is in All Mail and under any number of labels, Done takes a
   * label off, labels have colours, and its IMAP has message and thread IDs of its own.
   */
  labels: boolean
  /** The role of the folder that holds mail of `role`: All Mail where there are labels, else that role's own. */
  keptIn: (role: 'inbox' | 'sent' | 'archive' | 'drafts') => string
  /** Whether the copy keeps the folder with `role`; under labels, only those a message can't also be elsewhere. */
  syncs: (role: string | null) => boolean
  /** How mail goes out: through Gmail's API, Graph (`shared`, a shared mailbox's), or SMTP. The APIs file the Sent copy themselves. */
  sends: 'gmail' | 'graph' | 'shared' | 'smtp'
  /** The largest message, as sent, it takes; null where its server says (SMTP's SIZE). */
  largest: number | null
  /**
   * Who keeps the auto-reply and filters: the provider itself, with whom an auto-reply may answer and whether a filter
   * can star; a Sieve script where the server takes one; or Dispatch, as for a Microsoft shared mailbox, whose rules
   * only an admin may change.
   */
  keeper: { where: 'google' | 'microsoft'; audiences: Audience[]; stars: boolean } | 'sieve' | 'dispatch'
  /** Gmail puts what mail books in the calendar itself, a few minutes after it comes. */
  addsBookings: boolean
  /**
   * Its mailbox is Exchange's, which Graph answers for: which meeting a mail is about by the mail's Message-ID, though
   * it carries no invitation, and which of the folders IMAP lists hold mail.
   */
  exchange: boolean
  /** Moving mail into or out of Junk tells its junk filter, as Outlook's Report button does. */
  reportsJunk: boolean
  /** Its own settings list the addresses it sends as, with their signatures (Gmail's "Send mail as"). */
  sendAs: boolean
  /** The company whose calendar it has, which tells who is free when and is named for what it made or keeps. */
  company: 'Google' | 'Microsoft' | null
  /** Where files too large to send, and an event's files, are put and linked from. */
  cloud: 'Drive' | 'OneDrive' | null
  /** The meetings its calendar makes links for. */
  meetings: 'Google Meet' | 'Teams' | null
  /** Its contacts' name, where contacts are saved with the account itself, and whether they have groups Dispatch can change. */
  contacts: string | null
  groups: boolean
  /** Its tasks' service, which can show its task lists. */
  tasks: 'Google Tasks' | 'Microsoft To Do' | null
}

// The folders the copy keeps on Gmail, where labels appear as folders and All Mail holds everything.
const GMAIL_SYNCED = ['inbox', 'all', 'sent', 'drafts', 'spam', 'trash', 'snoozed']

const imap: MailProvider = {
  host: null,
  labels: false,
  keptIn: (role) => role,
  syncs: (role) => role !== 'starred',
  sends: 'smtp',
  largest: null,
  keeper: 'sieve',
  addsBookings: false,
  exchange: false,
  reportsJunk: false,
  sendAs: false,
  company: null,
  cloud: null,
  meetings: null,
  contacts: null,
  groups: false,
  tasks: null,
}

const google: MailProvider = {
  ...imap,
  host: 'Gmail',
  labels: true,
  keptIn: () => 'all',
  syncs: (role) => GMAIL_SYNCED.includes(role as string),
  sends: 'gmail',
  largest: PROVIDER_LARGEST,
  keeper: { where: 'google', audiences: ['all', 'contacts', 'organisation'], stars: true },
  addsBookings: true,
  sendAs: true,
  company: 'Google',
  cloud: 'Drive',
  meetings: 'Google Meet',
  contacts: phrase('Google contacts'),
  groups: true,
  tasks: 'Google Tasks',
}

const microsoft: MailProvider = {
  ...imap,
  host: 'Outlook',
  sends: 'graph',
  largest: PROVIDER_LARGEST,
  keeper: { where: 'microsoft', audiences: ['all', 'contacts', 'organisation'], stars: false },
  exchange: true,
  reportsJunk: true,
  company: 'Microsoft',
  cloud: 'OneDrive',
  meetings: 'Teams',
  contacts: phrase('Outlook contacts'),
  tasks: 'Microsoft To Do',
}

const shared: MailProvider = { ...microsoft, sends: 'shared', keeper: 'dispatch', reportsJunk: false }

/** The provider of an account's mail. */
export const providerOf = (account: { kind: string; via?: string }): MailProvider =>
  account.kind === 'google' ? google : account.kind === 'microsoft' ? (account.via ? shared : microsoft) : imap
