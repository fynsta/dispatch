// Mail's routes (server/routes/mail.js): folders, the mailbox's own settings, lists, reading, and what is done to messages.
import type { Invite } from './calendar.js'
import type { App as AppOf } from './routes.js'
import type { Security } from './trust.js'

export type Person = { name?: string; address?: string }
/**
 * `parent` is the path of the folder it is in, which need not be listed, and `color` its color, in Gmail or set in Dispatch.
 * A feed, as a folder of the feeds, has its `url`, the `error` its last fetch ended in, and `icon`, the version of its
 * site's icon, when it has one. `builtIn`: for one of the folders Exchange makes in every mailbox, Graph's name for it,
 * such as sentitems.
 */
export type Folder = {
  path: string
  name: string
  role: string | null
  builtIn?: string
  parent?: string | null
  color?: string
  url?: string
  error?: string | null
  icon?: string | null
  /** For a feed, whether its items show the whole article from their pages. */
  articles?: boolean
  /** Set on a folder another user shares: `owner` whose (null for public folders), `inbox` whether it is their inbox. */
  shared?: { owner: string | null; inbox: boolean }
  /** For such a folder, what the user may do in it, as RFC 4314's letters, or null where the server doesn't say. */
  rights?: string | null
}
export type Summary = {
  id: string
  accountId: string
  folder: string
  uid: number
  messageId: string | null
  parents: string[]
  threadId: string | null
  from: Person
  to: Person[]
  subject: string
  date: string
  /** When it came back from snoozing, which places it in the list in place of its date. */
  woke: string | null
  seen: boolean
  starred: boolean
  draft: boolean
  /** Whether the user has answered it, as its \\Answered flag says, which Dispatch and other mail apps set on replying. */
  answered?: boolean
  /** Whether the user has forwarded it, as its $Forwarded says. */
  forwarded?: boolean
  /** Whether it came through a list or a machine sent it. */
  bulk?: boolean
  /** On Gmail, the labels of the user's own it has, by their folders' paths. */
  labels?: string[]
  snippet: string
  /** For a feed's item, the ID of its feed, and the page it is about. */
  feed?: string
  link?: string | null
  /** For a feed's item that is a post about a page elsewhere, that page; `link` is the post's. */
  external?: string | null
  /** The page on its sender's site it points to, as Gmail's buttons do, once its HTML is in the copy on this Mac. */
  action?: { name: string; url: string } | null
}
export type Message = {
  subject: string
  from: Person
  /** Who sent it for whoever it is from, where they differ (its Sender:), as a member of a shared mailbox does. */
  by?: Person
  replyTo: Person[]
  to: Person[]
  cc: Person[]
  /** Whom it was blind copied to, which only the sender's own copy tells. */
  bcc?: Person[]
  date: string
  messageId?: string
  references: string[]
  html: string | null
  text: string
  /** `locked`: protected with a password, so nothing has checked what is in it. */
  attachments: { index: number; filename: string; contentType: string; size: number; locked?: boolean }[]
  /** Whether it came through a list that says how to unsubscribe. */
  unsubscribe: boolean
  /** The mailing list it came through, by its List-Id, and the address that writes to it where it takes mail (List-Post). */
  list?: MailingList
  /** The calendar invitation it carries, or an answer to one. */
  invite?: Invite | null
  /**
   * A meeting it invites to or says was called off, to ask about (`meeting`): the event an invitation that cancels names,
   * or for Outlook's mail, which carries none, its Message-ID, which Exchange knows it by, and its title and organizer.
   */
  meeting?: { uid?: string; start?: string; subject?: string; topic?: string; organizer?: string; name?: string; messageId?: string }
  /** For mail that came back, to whom it couldn't go and why. */
  bounce?: Bounce | null
  /** For a read receipt that came back, who opened which message. */
  receipt?: Receipt
  /**
   * Where it asks for a read receipt not yet sent or refused: where to, and whether to send it without asking, with
   * receipts set to Always (see server/mail/receipts.js).
   */
  asksReceipt?: { address: string; name: string; auto: boolean }
  /** Why it may not be from whom it says, each a sentence; absent for nearly all mail. */
  hints?: string[]
  /** Those of `hints` that hold still where the user trusts the sender: that it couldn't be confirmed, what a message forwarded in it claims. */
  whenTrusted?: string[]
  /** Its links whose text is an address on another site than they go to (`says`, `goes`: the two sites). */
  deceptive?: { href: string; says: string; goes: string }[]
  unsafeLinks?: { href: string; url: string; source: 'PhishTank'; checked: number; expires: number }[]
  mark?: { domain: string; evidence: 'receiver-bimi' }
  /** For mail signed or encrypted with S/MIME or PGP, what that says. */
  security?: Security
  /** For a feed's item, the page it is about. */
  link?: string | null
  /** For a feed's item that is a post about a page elsewhere, as Daring Fireball's linked ones are, that page; `link` is the post's. */
  external?: string | null
  /** The page on its sender's site it points to, as Gmail's buttons do, with the sender's name for it (or ''). */
  action?: { name: string; url: string } | null
  /** The one-time code it brings, as a sign-in's or a verification's, to copy. */
  code?: string
  /** Read from the copy on this Mac while its server can't be reached, without its formatting or attachments. */
  offline?: boolean
}
/**
 * A read receipt: whose mail app says what became of one of the user's messages, `displayed` as it was opened, `deleted`
 * unopened, or `dispatched` or `processed`, passed on or handled without showing it; and which message it was.
 */
export type Receipt = {
  by: string
  disposition: 'displayed' | 'deleted' | 'dispatched' | 'processed' | string
  original: { messageId: string | null; subject: string; date: string | null } | null
}
/** A delivery report: the addresses a message couldn't go to, or not yet, and the message it was. */
export type Bounce = {
  /** Whether every address is still being tried. */
  delayed: boolean
  recipients: {
    address: string
    action: 'failed' | 'delayed'
    /** The code, as 5.1.1. */
    status: string
    /** Why, as Bounce.tsx says it in words; null when the code doesn't say. */
    reason: 'address' | 'domain' | 'moved' | 'off' | 'full' | 'large' | 'silent' | 'late' | 'refused' | 'unproven' | null
    /** What their server said, in its own words; '' for nothing. */
    said: string
  }[]
  original: { subject: string; date: string | null; messageId: string | null; to: Person[]; uid: string | null } | null
  /**
   * The event whose invitation it was, from the calendars; `booking` the token of a booking made through the user's own
   * booking link, which cancelling takes.
   */
  invitation: { id: string; calendar: string; uid: string; summary: string; start: string; end: string; allDay: boolean; booking: string | null } | null
}
/** How to undo a move: the messages, now in `from`, go back to `to`. */
export type Moved = { accountId: string; from: string; to: string; messages: { was: number; uid?: number; messageId: string | null }[] }
export type ListOrder = 'newest' | 'oldest'
/** A mailing list, by its List-Id, its name, and the address that writes to it where it takes mail. */
export type MailingList = { id: string; name: string; post?: string }
/**
 * A muted conversation, by the host's thread ID or the Message-IDs of its messages and of those they answer; or with
 * `list` a muted mailing list, by its List-Id, and its `name`.
 */
export type Muted = { accountId: string; threadId: string | null; ids: string[]; list?: string; name?: string }
/** A conversation a saved draft answers: by the Message-IDs it answers, and the host's thread ID where it has one. */
export type DraftReply = { threadId: string | null; ids: string[] }
/** Where each account's next page starts: a message number on the server, or `cache:` and how many loaded from the copy. */
export type Cursor = Record<string, number | string>
/**
 * A page of a list; `left`, how many come after it, where the server can say. `deeper` when the server may find more for
 * a search than the copy on this Mac did, which `deep` asks it for.
 */
export type Page = { messages: Summary[]; cursor: Cursor | null; errors: { email: string; error: string }[]; deeper?: boolean; left?: number }

/** Where a mailbox's auto-reply or filters are kept: with Gmail, Outlook, the mail server's Sieve, or in Dispatch. */
export type Keeper = 'google' | 'microsoft' | 'sieve' | 'dispatch'
export type Audience = 'all' | 'contacts' | 'organisation'
/** `text` is Markdown; `start` and `end` are days, YYYY-MM-DD, from the start of one to the end of the other. */
export type AutoReply = { enabled: boolean; subject: string; text: string; start: string | null; end: string | null; audience: Audience }
/** What the account's host can do with an auto-reply, and the one it has; null where it takes none. */
export type AutoReplyState = { where: Keeper; audiences: Audience[]; schedule: boolean; value: AutoReply } | null
/** `from` is a sender's address or name containing the words; `sender`, as a block saves, that address and no other. */
export type FilterWhen = { from?: string; sender?: string; to?: string; subject?: string; words?: string; attachment?: boolean }
export type FilterThen = { folder?: string; archive?: boolean; read?: boolean; star?: boolean; trash?: boolean }
export type Filter = { id: string; when: FilterWhen; then: FilterThen }
/** The account's filters, what its host lets them do, and those made elsewhere that only show as words. */
export type Filters = { where: Keeper; when: (keyof FilterWhen)[]; then: (keyof FilterThen)[]; rules: Filter[]; foreign: { id: string; description: string }[] }

export type Routes = {}
export type App = AppOf<Routes>
