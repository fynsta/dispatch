// Mail's routes (server/routes/mail.ts): folders, mailbox settings, lists, reading, and actions on messages.
import type { Invite } from './calendar.js'
import type { App as AppOf } from './routes.js'
import type { TaskMail } from './tasks.js'
import type { Security } from './trust.js'
import type { SearchOrder } from './settings.js'

export type Person = { name?: string; address?: string }
/**
 * `parent` is the path of the containing folder (which need not be listed); `color` is set in Gmail or in Dispatch. A
 * feed, listed as a folder of feeds, has its `url`, the `error` from its last fetch, and `icon` (the version of its
 * site's icon) when it has one. `builtIn` marks a folder Exchange creates in every mailbox, with Graph's name for it
 * (e.g. sentitems).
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
  /** Set on a folder another user shares: `owner` is whose it is (null for public folders), `inbox` whether it is their inbox, `role` its role in their mailbox. */
  shared?: { owner: string | null; inbox: boolean; role?: string | null }
  /** For a shared folder, the user's rights as RFC 4314 letters, or null when the server doesn't say. */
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
  /** When it returned from snoozing; the list orders it by this instead of its date. */
  woke: string | null
  seen: boolean
  starred: boolean
  draft: boolean
  /** Whether the user has answered it (its \\Answered flag, set by Dispatch and other mail apps when replying). */
  answered?: boolean
  /** Whether the user has forwarded it (its $Forwarded flag). */
  forwarded?: boolean
  /** Whether it came through a mailing list or was sent by a machine. */
  bulk?: boolean
  /** In search results, how well the user knows its sender: 1 written to or the user themself, 0 not, -1 bulk. Search ranks by it. */
  known?: number
  /** On Gmail, the user's own labels on it, as their folder paths. */
  labels?: string[]
  snippet: string
  /** The files it holds, by name, from its structure; none until the server has said. */
  files?: { name: string; size: number; type: string }[]
  /** For a forward, who the forwarded mail is from. */
  origin?: Person
  /** For a feed item: its feed's ID and the page it is about. */
  feed?: string
  link?: string | null
  /** For a feed item that is a post about a page elsewhere: that page (`link` is the post's). */
  external?: string | null
  /** For a feed item: how many times its feed corrected it, so a copy kept from before is fetched again. */
  version?: number
  /** The page on its sender's site that it points to (like Gmail's buttons), once its HTML is in the local copy. */
  action?: { name: string; url: string } | null
}
type Place = { code?: string; name?: string; city?: string }
/**
 * A flight a message books. Times are the clocks at its airports, as airlines give them: '2026-04-03T10:40', or
 * '2026-04-03' when only the day is known.
 */
export type Flight = {
  /** The airline's IATA code ("LX") and the flight number ("1736"). */
  airline: string
  number: string
  /** The airline's name, when the mail or its code gives it. */
  name?: string
  /** The airports by code and name, plus the city each serves where its code is known. */
  from: Place
  to: Place
  departs: string
  arrives?: string
  /** Duration, and the times as instants with the airports' zones, when both times and airports are known. */
  minutes?: number
  span?: { start: string; end: string; timeZone: string; endTimeZone: string }
  /** The booking code and seat, when the mail or other mail of its booking gives them. */
  reference?: string
  seat?: string
  /** Its event in the user's calendars, as Gmail adds flights. */
  event?: BookedEvent
  /** Set when this message cancels it. */
  cancelled?: true
  /**
   * What later mail says differently: cancelled, or a new number, times and seat; with the mail that says so.
   */
  change?: { mail: TaskMail; cancelled?: true; number?: string; departs?: string; arrives?: string; seat?: string }
  /** What it was before, where the previous mail of the same booking said otherwise: the earlier number, times and seat. */
  was?: { mail: TaskMail; number?: string; departs?: string; arrives?: string; seat?: string }
}
/**
 * A hotel stay a message books. Times are the hotel's clock: when check-in opens and by when check-out is due,
 * '2026-12-03T16:00', or the day alone, '2026-12-03'.
 */
export type Hotel = {
  name: string
  checkIn: string
  checkOut: string
  /** The hotel's address (one line), phone and the booking number, when the mail gives them. */
  address?: string
  phone?: string
  reference?: string
  /** The hotel's own number for a booking made through an agency, when the mail gives it. */
  hotelReference?: string
  /** Its event in the user's calendars, as Gmail adds stays. */
  event?: BookedEvent
  /** Set when this message cancels it. */
  cancelled?: true
  /** What later mail of the same booking says differently: cancelled, or a new number from the hotel; with the last mail that says so. */
  change?: { mail: TaskMail; cancelled?: true; hotelReference?: string }
  /** The hotel's number the previous mail of the same booking gave, where it differs, with that mail. */
  was?: { mail: TaskMail; hotelReference?: string }
}
/** The calendar event for something a message books, as Gmail adds bookings. */
export type BookedEvent = { id: string; start: string; end: string; summary: string }
/**
 * A train or bus journey a message books, one leg per change. Times are the clocks at the stops, as operators give
 * them: '2026-11-13T10:13'.
 */
export type Stop = { name: string; platform?: string; city?: string; country?: string; timeZone?: string }
export type Journey = {
  /** The line as its operator names it ("ICE 599", "N42") and the operator, when the mail gives them. */
  line?: string
  operator?: string
  /**
   * The stations or stops by name as in the mail ("Frankfurt(Main)Hbf"), each with its platform when given, and the city,
   * country (ISO code) and time zone it is likely in when its name tells (see bookings/places.ts).
   */
  from: Stop
  to: Stop
  departs: string
  arrives?: string
  /** The coach and seat and the booking number, when the mail gives them. */
  coach?: string
  seat?: string
  reference?: string
  event?: BookedEvent
  /** Set when this message cancels it. */
  cancelled?: true
}
/** A restaurant table a message books for `party` people at `start` by the restaurant's clock: '2026-11-14T19:30'. */
export type Restaurant = {
  name: string
  start: string
  end?: string
  party?: number
  address?: string
  phone?: string
  reference?: string
  event?: BookedEvent
}
/**
 * A ticket a message books (game, concert and the like) for `start` by the local clock at the venue: '2026-11-15T13:25',
 * or the day alone.
 */
export type Ticket = {
  name: string
  start: string
  end?: string
  /** The venue's name and address. */
  venue?: string
  address?: string
  /** The seating as the ticket gives it: section or block, row and seats ("5, 6"). */
  section?: string
  row?: string
  seats?: string
  phone?: string
  reference?: string
  event?: BookedEvent
}
/** An appointment a message books, with whom (`name`), at `start` by the local clock there: '2026-11-12T17:30'. */
export type Appointment = {
  name: string
  start: string
  end?: string
  address?: string
  phone?: string
  reference?: string
  event?: BookedEvent
}
/** What a message books, by kind: each as `Message` has them, [] for none. */
export type Booked = { [K in 'flights' | 'hotels' | 'trains' | 'buses' | 'restaurants' | 'tickets' | 'appointments']: NonNullable<Message[K]> }
export type Message = {
  subject: string
  from: Person
  /** Who actually sent it on behalf of the From address when they differ (its Sender: header), e.g. a shared-mailbox member. */
  by?: Person
  replyTo: Person[]
  to: Person[]
  cc: Person[]
  /** Blind-copied recipients; only the sender's own copy has them. */
  bcc?: Person[]
  date: string
  messageId?: string
  references: string[]
  html: string | null
  text: string
  /** The language tag of what it says itself, without what it quotes, when there is enough of it to tell. */
  language?: string
  /** `locked`: password-protected, so its content hasn't been checked. */
  attachments: { index: number; filename: string; contentType: string; size: number; locked?: boolean; pages?: number }[]
  /** Whether it came through a list that says how to unsubscribe. */
  unsubscribe: boolean
  /** The mailing list it came through (List-Id) and, if the list takes mail, its posting address (List-Post). */
  list?: MailingList
  /** The calendar invitation it carries, or an answer to one. */
  invite?: Invite | null
  /**
   * A meeting that it invites to or says was cancelled, to look up (`meeting`): the event named by a cancelling
   * invitation or, for Outlook's mail (which carries no invitation), its Message-ID (how Exchange knows it), title and organizer.
   */
  meeting?: { uid?: string; start?: string; subject?: string; topic?: string; organizer?: string; name?: string; messageId?: string }
  /** For a bounce: to whom it couldn't be delivered and why. */
  bounce?: Bounce | null
  /** For a returned read receipt: who opened which message. */
  receipt?: Receipt
  /**
   * Set when it asks for a read receipt that has not been sent or refused: the address to send it to, and whether to send
   * without asking (receipts set to Always; see server/mail/receipts.ts).
   */
  asksReceipt?: { address: string; name: string; auto: boolean }
  /** Reasons it may not be from whom it claims, one sentence each; absent for nearly all mail. */
  hints?: string[]
  /** The `hints` that still apply when the user trusts the sender: it couldn't be confirmed, or what a message forwarded in it claims. */
  whenTrusted?: string[]
  /** Links whose visible text is an address on a different site than they go to (`says`, `goes`: the two sites). */
  deceptive?: { href: string; says: string; goes: string }[]
  unsafeLinks?: { href: string; url: string; source: 'PhishTank'; checked: number; expires: number }[]
  mark?: { domain: string; evidence: 'receiver-bimi' }
  /** For S/MIME or PGP signed or encrypted mail: what that reports. */
  security?: Security
  /** For a feed item: the page it is about. */
  link?: string | null
  /** For a feed item that is a post about a page elsewhere (like Daring Fireball's linked posts): that page; `link` is the post's. */
  external?: string | null
  /** For a feed item: its article is still being fetched; what the feed sent shows until `whole` is requested. */
  fetching?: boolean
  /** The page on its sender's site that it points to (like Gmail's buttons), with the sender's name for it (or ''). */
  action?: { name: string; url: string } | null
  /** The one-time code it carries (sign-in or verification), to copy. */
  code?: string
  /** The flights it books (server/bookings/flights.ts). */
  flights?: Flight[]
  /** The hotel stays it books (server/bookings/hotels.ts). */
  hotels?: Hotel[]
  /** The trains and buses it books (server/bookings/trains.ts, buses.ts), and tables, tickets and appointments (reservations.ts). */
  trains?: Journey[]
  buses?: Journey[]
  restaurants?: Restaurant[]
  tickets?: Ticket[]
  appointments?: Appointment[]
  /**
   * For mail of a Google account that arrived a few minutes ago: until when Gmail may still add what it books to the
   * calendar. Adding it before then could add it twice.
   */
  gmailAdds?: string
  /** Read from the local copy while its server is unreachable, without formatting or attachments. */
  offline?: boolean
}
/**
 * A read receipt: whose mail app reports what became of one of the user's messages: `displayed` (opened), `deleted`
 * (unopened), or `dispatched`/`processed` (passed on or handled without showing it); and which message it was.
 */
export type Receipt = {
  by: string
  disposition: 'displayed' | 'deleted' | 'dispatched' | 'processed' | string
  original: { messageId: string | null; subject: string; date: string | null } | null
}
/** A delivery report: the addresses a message couldn't be delivered to (or not yet) and the original message. */
export type Bounce = {
  /** Whether every address is still being retried. */
  delayed: boolean
  recipients: {
    address: string
    action: 'failed' | 'delayed'
    /** The enhanced status code, e.g. 5.1.1. */
    status: string
    /** The reason category (worded in Bounce.tsx); null when the code doesn't say. */
    reason: 'address' | 'domain' | 'moved' | 'off' | 'full' | 'large' | 'silent' | 'late' | 'refused' | 'unproven' | null
    /** What their server said, in its own words; '' for nothing. */
    said: string
  }[]
  original: { subject: string; date: string | null; messageId: string | null; to: Person[]; uid: string | null } | null
  /**
   * The calendar event whose invitation bounced; `booking` is the token of a booking made through the user's own booking
   * link, which cancelling uses.
   */
  invitation: { id: string; calendar: string; uid: string; summary: string; start: string; end: string; allDay: boolean; booking: string | null } | null
}
/** A message moved: its UID before (`was`) and where it is now, if known yet. */
export type MovedMessage = { was: number; uid?: number | null; messageId: string | null }
/** A conversation snoozed in Snoozed: when it wakes, the folder it then goes `to`, and what recognizes replies to it. */
export type Snoozing = { at: string; to: string; messages: MovedMessage[]; ids: string[]; threadId: string | null }
/**
 * How to undo a move: the messages, now in `from`, go back to `to`. `here` (a snooze job's ID) marks a snooze for the
 * user alone, which moved nothing. `snoozes` are those the move ended by taking mail out of Snoozed, which undoing it
 * puts back.
 */
export type Moved = { accountId: string; from: string; to: string; messages: MovedMessage[]; here?: string; snoozes?: Snoozing[] }
/** A message by location. */
export type Item = { accountId: string; folder: string; uid: number; messageId?: string | null }
/** A conversation as the server completes it: its messages, the Message-IDs they have and reply to, and the host's thread ID. */
export type Conversation = { items: Item[]; ids?: string[]; threadId?: string | null }
/** Where messages are moved: the account's folder with that role, or a folder by path. */
export type MoveTo = 'archive' | 'trash' | 'spam' | 'inbox' | { path: string }
/** What undoing moves restored: each message's folder, its UID before (`was`) and its UID there now, where known. */
export type Restored = { accountId: string; folder: string; was: number | null; uid?: number | null }
/** What deleting a folder removes: the folder, its subfolders and their messages. */
export type FolderSize = { folders: number; messages: number }
/** A view's list or search in it: `account` is a source ID, `role` a folder role, `split` an inbox split ID. */
/** `label` is an Outlook label, whose mail is in any of the account's folders. */
export type View = { account?: string; folder?: string; role?: string; split?: string; label?: string; q?: string }
/** An account's failure in a multi-account answer. */
export type Failed = { accountId: string; email: string; error: string }
/** How unsubscribing went: one click, by mail, or only on the sender's page at `url`; or there is no way. */
export type Unsubscribed = { how: 'one-click' | 'mail' | 'page' | 'none'; url?: string }
export type ListOrder = 'newest' | 'oldest'
/** A mailing list: its List-Id, name, and the address that posts to it where it takes mail. */
export type MailingList = { id: string; name: string; post?: string }
/** A mailing list to mute or unmute in an account, by its List-Id. */
export type MutedList = { accountId: string; id: string; name?: string }
/**
 * A muted conversation, identified by the host's thread ID or the Message-IDs of its messages and the ones they reply
 * to, and its `subject`; or, with `list`, a muted mailing list (its List-Id) and its name as `subject`.
 */
export type Muted = { id: string; accountId: string; threadId: string | null; ids: string[]; subject: string; list?: string }
/** A conversation that a saved draft replies to: the Message-IDs it replies to, and the host's thread ID if any. */
export type DraftReply = { threadId: string | null; ids: string[] }
/** Where each account's next page starts: a message number on the server, or `cache:` plus the number loaded from the local copy. */
export type Cursor = Record<string, number | string>
/**
 * A page of a list. `left` is how many follow it, where the server can say. `deeper` means the server may find more for
 * a search than the local copy did; `deep` requests it.
 */
export type Page = { messages: Summary[]; cursor: Cursor | null; errors: Failed[]; deeper?: boolean; left?: number }

/** Where a mailbox's auto-reply or filters are stored: Gmail, Outlook, the mail server's Sieve, or Dispatch. */
export type Keeper = 'google' | 'microsoft' | 'sieve' | 'dispatch'
export type Audience = 'all' | 'contacts' | 'organisation'
/** `text` is Markdown; `start` and `end` are days (YYYY-MM-DD) bounding the period. */
export type AutoReply = { enabled: boolean; subject: string; text: string; start: string | null; end: string | null; audience: Audience }
/** What the account's host supports for auto-replies, and the current one; null when it supports none. */
export type AutoReplyState = { where: Keeper; audiences: Audience[]; schedule: boolean; value: AutoReply } | null
/**
 * `from` matches a sender's address or name containing the words; `sender` matches exactly that address (as a block saves it).
 * `unless` is words none of which the mail may have. `search` is a whole search, as typed in Dispatch, for hosts that filter by one.
 */
export type FilterWhen = { from?: string; sender?: string; to?: string; subject?: string; words?: string; search?: string; unless?: string; attachment?: boolean }
/** `folder` moves the mail there; `label` adds a Gmail label and leaves it in the inbox; `forward` sends it on to that address and keeps it. */
export type FilterThen = { folder?: string; label?: string; archive?: boolean; read?: boolean; star?: boolean; trash?: boolean; forward?: string }
export type Filter = { id: string; when: FilterWhen; then: FilterThen }
/**
 * The account's filters, what its host lets them do, and filters made elsewhere that can only be shown as text.
 * `forwardsTo` is the addresses Gmail has confirmed for forwarding, the only ones its filters forward to; other hosts forward to any.
 */
export type Filters = { where: Keeper; when: (keyof FilterWhen)[]; then: (keyof FilterThen)[]; forwardsTo?: string[]; rules: Filter[]; foreign: { id: string; description: string }[] }

/** A label: a Gmail label's path, or an Outlook category's name. `color` is one of FOLDER_COLORS, another color as #rrggbb, or null for none. */
export type Label = { name: string; color: string | null }

export type Routes = {
  // Each account's folders, or why they couldn't be fetched; `labels` for an account whose labels are Outlook's categories.
  'GET /api/folders': { answer: ({ accountId: string; folders: Folder[]; labels?: Label[] } | Failed)[] }
  // An Outlook account's labels. `to` renames one; `color` is one of FOLDER_COLORS, or null for none.
  'POST /api/categories': { body: { accountId: string; name: string; color?: string | null }; answer: {} }
  'PATCH /api/categories': { body: { accountId: string; name: string; to?: string; color?: string | null }; answer: {} }
  'DELETE /api/categories': { body: { accountId: string; name: string }; answer: {} }
  // `color` is one of FOLDER_COLORS, or null for none.
  'POST /api/folders/color': { body: { accountId: string; path: string; color?: string | null }; answer: {} }
  'POST /api/folders': { body: { accountId: string; name: string; parent?: string | null }; answer: { path: string } }
  // `moved`: the paths of the folder and its subfolders, before and after.
  'POST /api/folders/rename': { body: { accountId: string; path: string; name?: string; parent?: string | null }; answer: { path: string; moved: { from: string; to: string }[] } }
  'GET /api/folders/size': { query: { account: string; path: string }; answer: FolderSize }
  // `deleted`: the deleted paths, deepest first.
  'POST /api/folders/delete': { body: { accountId: string; path: string }; answer: { deleted: string[] } }
  // Trash only; `deleted` is how many messages.
  'POST /api/folders/empty': { body: { accountId: string; path: string }; answer: { deleted: number } }
  'GET /api/autoreply': { query: { account: string }; answer: AutoReplyState }
  'PUT /api/autoreply': { body: AutoReply & { accountId: string }; answer: AutoReplyState }
  'GET /api/filters': { query: { account: string }; answer: Filters }
  'POST /api/filters': { body: { accountId: string; rule: Pick<Filter, 'when' | 'then'> }; answer: Filters }
  'PUT /api/filters/:id': { body: { accountId: string; rule: Pick<Filter, 'when' | 'then'> }; answer: Filters }
  'DELETE /api/filters/:id': { body: { account: string }; answer: Filters }
  // `cursor` is a page's Cursor as JSON; `deep: '1'` also asks the servers when the local copy found all it could (Page's `deeper`).
  // With `order` best, a search's first page also holds its best matches from the copy, however old.
  'GET /api/messages': { query: View & { order?: SearchOrder; deep?: string; cursor?: string }; answer: Page }
  // `more` is set when an account has more than the maximum returned.
  'GET /api/every': { query: View; answer: { messages: Summary[]; more?: boolean; errors: Failed[] } }
  'GET /api/message': { query: { account: string; folder: string; uid: string; whole?: string }; answer: Message }
  // For the command line: a message by the `id` /api/shortcuts/find gives it.
  'GET /api/cli/message': { query: { id: string }; answer: Message }
  // For the command line: the messages by their `ids`, moved to a role's folder or the folder at a path, which each
  // account lacking it gets first.
  'POST /api/cli/move': { body: { ids: string[]; to: string }; answer: { moved: number } }
  // Null when the local copy doesn't have it.
  // `place`: the folder it is in, where the account's folder list has it.
  'GET /api/where': { query: { messageId: string; account?: string }; answer: (Summary & { place?: Folder }) | null }
  // What a message books, requested again as the calendars change.
  'GET /api/bookings': { query: { account: string; folder: string; uid: string }; answer: Booked }
  // Refused when the message asks for no receipt.
  'POST /api/receipt': { body: { accountId: string; folder: string; uid: number; send: boolean; automatically?: boolean }; answer: { sent: boolean } }
  // `sizes` by each conversation's `key`, only for those the local copy holds completely.
  'POST /api/sizes': { body: { conversations: { key: string; accountId: string; folder: string; threadId: string | null; ids?: string[] }[] }; answer: { sizes: Record<string, number> } }
  'POST /api/conversation': { body: { accountId: string; folder: string; threadId: string | null; ids?: string[] }; answer: Summary[] }
  'POST /api/unsubscribe': { body: Item; answer: Unsubscribed }
  'POST /api/flag': { body: { items: Item[]; flag: 'seen' | 'starred'; value: boolean }; answer: {} }
  // Marks everything unread in the folder (the Inbox if omitted) read, for mail and feeds alike; `items` are those marked, for undo.
  'POST /api/read-all': { body: { accountId: string; folder?: string }; answer: { items: Item[] } }
  // Fetches anew: a mail account reaches its server again and brings every folder's copy up to date (refused while it
  // can't be reached); feeds fetch those in `folder` (all feeds if omitted).
  'POST /api/refresh': { body: { accountId: string; folder?: string }; answer: {} }
  // `forGood` lets mail moved to Trash from Trash or Spam be deleted.
  'POST /api/move': { body: { items: Item[]; conversations?: Conversation[]; to: MoveTo; forGood?: boolean }; answer: { undo: Moved[] } }
  // Gmail's labels, given as folder paths, or Outlook's categories, by name.
  'POST /api/labels': { body: { accountId: string; conversations: { threadId?: string | null; ids?: string[]; subject?: string }[]; add?: string[]; remove?: string[] }; answer: {} }
  'GET /api/muted': { answer: Muted[] }
  'POST /api/mute': { body: { threads: (Conversation & { subject?: string })[] }; answer: { undo: Moved[] } }
  // Marks `threads` done, and the list's other mail in the inbox.
  'POST /api/mute-list': { body: { list: MutedList; threads: Conversation[] }; answer: { undo: Moved[] } }
  'POST /api/unmute': { body: { threads: Conversation[] }; answer: {} }
  'POST /api/unmute-list': { body: { list: MutedList }; answer: {} }
}
export type App = AppOf<Routes>
