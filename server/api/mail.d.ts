// Mail's routes (server/routes/mail.js): folders, the mailbox's own settings, lists, reading, and what is done to messages.
import type { Invite } from './calendar.js'
import type { App as AppOf } from './routes.js'
import type { TaskMail } from './tasks.js'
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
  /** For a forward, whom the mail it passes on is from. */
  origin?: Person
  /** For a feed's item, the ID of its feed, and the page it is about. */
  feed?: string
  link?: string | null
  /** For a feed's item that is a post about a page elsewhere, that page; `link` is the post's. */
  external?: string | null
  /** The page on its sender's site it points to, as Gmail's buttons do, once its HTML is in the copy on this Mac. */
  action?: { name: string; url: string } | null
}
type Place = { code?: string; name?: string; city?: string }
/**
 * A flight a message books. Its times are the clocks at its airports, as airlines give them: '2026-04-03T10:40', or
 * '2026-04-03' when only its day is known.
 */
export type Flight = {
  /** The airline's IATA code, as "LX", and the flight's number, as "1736". */
  airline: string
  number: string
  /** The airline's name, where the mail or its code says it. */
  name?: string
  /** The airports, by code and name, and the city each serves where its code is known. */
  from: Place
  to: Place
  departs: string
  arrives?: string
  /** How long it takes, and its times as instants with its airports' zones, where both its times and airports are known. */
  minutes?: number
  span?: { start: string; end: string; timeZone: string; endTimeZone: string }
  /** The booking's code and the seat, where the mail gives them. */
  reference?: string
  seat?: string
  /** Its event in the user's calendars, as Gmail puts flights there. */
  event?: BookedEvent
  /**
   * What became of it, where mail that came after says other than this one: cancelled, or its new number and times; and
   * the mail that says so.
   */
  change?: { mail: TaskMail; cancelled?: true; number?: string; departs?: string; arrives?: string }
  /** What it was before, where the last mail of its booking before this one said other: its number and times then. */
  was?: { mail: TaskMail; number?: string; departs?: string; arrives?: string }
}
/**
 * A hotel stay a message books. Its times are the hotel's clock: from when one may check in and by when one must check
 * out, '2026-12-03T16:00', or the day alone, '2026-12-03'.
 */
export type Hotel = {
  name: string
  checkIn: string
  checkOut: string
  /** The hotel's address in a line, its phone, and the booking's number, where the mail gives them. */
  address?: string
  phone?: string
  reference?: string
  /** Its event in the user's calendars, as Gmail puts stays there. */
  event?: BookedEvent
  /** That this message calls it off. */
  cancelled?: true
  /** That mail of the same booking that came after this one calls it off, and the mail that says so. */
  change?: { mail: TaskMail; cancelled: true }
}
/** The event in the user's calendars of what a message books, as Gmail puts bookings there. */
export type BookedEvent = { id: string; start: string; end: string; summary: string }
/**
 * A train journey a message books, a leg each where it changes trains. Its times are the clock at its stations, as
 * operators give them: '2026-11-13T10:13'.
 */
export type Train = {
  /** The train as its operator names it, "ICE 599", and the operator, where the mail gives them. */
  train?: string
  operator?: string
  /** The stations, by name as the mail gives them, "Frankfurt(Main)Hbf", each with its platform where it is given. */
  from: { name: string; platform?: string }
  to: { name: string; platform?: string }
  departs: string
  arrives?: string
  /** Where one sits, and the booking's number, where the mail gives them. */
  coach?: string
  seat?: string
  reference?: string
  event?: BookedEvent
}
/** A table a message books at a restaurant, for `party` people, at `start` by the restaurant's clock: '2026-11-14T19:30'. */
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
 * A ticket a message books to a game, a concert or the like, at `start` by the clock where it is: '2026-11-15T13:25', or
 * its day alone.
 */
export type Ticket = {
  name: string
  start: string
  end?: string
  /** Where it is, by name and address. */
  venue?: string
  address?: string
  /** Where one sits, as the ticket gives it: its section or block, row and seats ("5, 6"). */
  section?: string
  row?: string
  seats?: string
  phone?: string
  reference?: string
  event?: BookedEvent
}
/** An appointment a message books, with whom (`name`), at `start` by the clock where it is: '2026-11-12T17:30'. */
export type Appointment = {
  name: string
  start: string
  end?: string
  address?: string
  phone?: string
  reference?: string
  event?: BookedEvent
}
/** What a message books, by kind: each as the Message gives them, [] for none. */
export type Booked = { [K in 'flights' | 'hotels' | 'trains' | 'restaurants' | 'tickets' | 'appointments']: NonNullable<Message[K]> }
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
  /** For a feed's item, that its article is still being fetched: what the feed sent shows until it is asked for `whole`. */
  fetching?: boolean
  /** The page on its sender's site it points to, as Gmail's buttons do, with the sender's name for it (or ''). */
  action?: { name: string; url: string } | null
  /** The one-time code it brings, as a sign-in's or a verification's, to copy. */
  code?: string
  /** The flights it books (see server/bookings/flights.js). */
  flights?: Flight[]
  /** The hotel stays it books (see server/bookings/hotels.js). */
  hotels?: Hotel[]
  /** The trains it books (see server/bookings/trains.js), and the tables, tickets and appointments (reservations.js). */
  trains?: Train[]
  restaurants?: Restaurant[]
  tickets?: Ticket[]
  appointments?: Appointment[]
  /**
   * Until when Gmail may still put what it books in the calendar, for mail of a Google account that came a few minutes
   * ago: adding it before then may add it twice.
   */
  gmailAdds?: string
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
/**
 * How to undo a move: the messages, now in `from`, go back to `to`. `here`: a snooze for the user alone, which moved
 * nothing, by its job's ID.
 */
export type Moved = { accountId: string; from: string; to: string; messages: { was: number; uid?: number | null; messageId: string | null }[]; here?: string }
/** A message, by where it is. */
export type Item = { accountId: string; folder: string; uid: number; messageId?: string | null }
/** A conversation as the server finds the rest of it: its messages, the Message-IDs they have and answer, and the host's thread ID. */
export type Conversation = { items: Item[]; ids?: string[]; threadId?: string | null }
/** Where messages are moved: the account's folder with that role, or a folder by its path. */
export type MoveTo = 'archive' | 'trash' | 'spam' | 'inbox' | { path: string }
/** What undoing moves brought back: each message's folder, its UID before (`was`) and its UID there now, where known. */
export type Restored = { accountId: string; folder: string; was: number | null; uid?: number | null }
/** What deleting a folder takes with it: it and the folders in it, and their messages. */
export type FolderSize = { folders: number; messages: number }
/** A view's list, or a search in it: `account` a source's ID, `role` a folder's role, `split` an inbox split's ID. */
export type View = { account?: string; folder?: string; role?: string; split?: string; q?: string }
/** How an account answered where it failed. */
export type Failed = { accountId: string; email: string; error: string }
/** How unsubscribing went: with one click, by mail, or only on the sender's page at `url`; or there is no way. */
export type Unsubscribed = { how: 'one-click' | 'mail' | 'page' | 'none'; url?: string }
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
export type Page = { messages: Summary[]; cursor: Cursor | null; errors: Failed[]; deeper?: boolean; left?: number }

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

export type Routes = {
  // Each account's folders, or why they couldn't be had.
  'GET /api/folders': { answer: ({ accountId: string; folders: Folder[] } | Failed)[] }
  // `color` one of FOLDER_COLORS, or null for none.
  'POST /api/folders/color': { body: { accountId: string; path: string; color?: string | null }; answer: {} }
  'POST /api/folders': { body: { accountId: string; name: string; parent?: string | null }; answer: { path: string } }
  // `moved`: the paths of the folder and those in it, before and after.
  'POST /api/folders/rename': { body: { accountId: string; path: string; name?: string; parent?: string | null }; answer: { path: string; moved: { from: string; to: string }[] } }
  'GET /api/folders/size': { query: { account: string; path: string }; answer: FolderSize }
  // `deleted`: the paths, the deepest first.
  'POST /api/folders/delete': { body: { accountId: string; path: string }; answer: { deleted: string[] } }
  // Trash's alone; `deleted`, how many messages.
  'POST /api/folders/empty': { body: { accountId: string; path: string }; answer: { deleted: number } }
  'GET /api/autoreply': { query: { account: string }; answer: AutoReplyState }
  'PUT /api/autoreply': { body: AutoReply & { accountId: string }; answer: AutoReplyState }
  'GET /api/filters': { query: { account: string }; answer: Filters }
  'POST /api/filters': { body: { accountId: string; rule: Pick<Filter, 'when' | 'then'> }; answer: Filters }
  'PUT /api/filters/:id': { body: { accountId: string; rule: Pick<Filter, 'when' | 'then'> }; answer: Filters }
  'DELETE /api/filters/:id': { body: { account: string }; answer: Filters }
  // `cursor`, a page's Cursor as JSON; `deep: '1'` asks the servers where the copy found all it could (Page's `deeper`).
  'GET /api/messages': { query: View & { order?: ListOrder; deep?: string; cursor?: string }; answer: Page }
  // `more` where an account has more than the most it gives.
  'GET /api/every': { query: View; answer: { messages: Summary[]; more?: boolean; errors: Failed[] } }
  // `peek: '1'` leaves it unread.
  'GET /api/message': { query: { account: string; folder: string; uid: string; peek?: string; whole?: string }; answer: Message }
  // Null where the copy of mail hasn't it.
  'GET /api/where': { query: { messageId: string; account?: string }; answer: { accountId: string; folder: string; inbox: boolean; date: string } | null }
  // What a message books again, as the calendars change.
  'GET /api/bookings': { query: { account: string; folder: string; uid: string }; answer: Booked }
  // Refused where it asks for none.
  'POST /api/receipt': { body: { accountId: string; folder: string; uid: number; send: boolean; automatically?: boolean }; answer: { sent: boolean } }
  // `sizes` by each conversation's `key`, for those the copy has whole.
  'POST /api/sizes': { body: { conversations: { key: string; accountId: string; folder: string; threadId: string | null; ids?: string[] }[] }; answer: { sizes: Record<string, number> } }
  'POST /api/conversation': { body: { accountId: string; folder: string; threadId: string | null; ids?: string[] }; answer: Summary[] }
  'POST /api/unsubscribe': { body: Item; answer: Unsubscribed }
  'POST /api/flag': { body: { items: Item[]; flag: 'seen' | 'starred'; value: boolean }; answer: {} }
  'POST /api/move': { body: { items: Item[]; conversations?: Conversation[]; to: MoveTo }; answer: { undo: Moved[] } }
  // Gmail's labels, by their folders' paths.
  'POST /api/labels': { body: { accountId: string; conversations: { threadId?: string | null; ids?: string[]; subject?: string }[]; add?: string[]; remove?: string[] }; answer: {} }
  'GET /api/muted': { answer: Muted[] }
  // With `list`, the mailing list they came through.
  'POST /api/mute': { body: { threads: (Conversation & { subject?: string })[]; list?: { accountId: string; id: string; name?: string } }; answer: { undo: Moved[] } }
  'POST /api/unmute': { body: { threads?: Conversation[]; list?: { accountId: string; id: string } }; answer: {} }
}
export type App = AppOf<Routes>
