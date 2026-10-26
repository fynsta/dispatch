import type { Appearance } from './mail/appearance'
import { phrase } from './i18n'

/** Dispatch updating itself, as server/updates.js tells it: `version` is the one running, `next` the one found. */
export type Updates = { status: 'idle' | 'checking' | 'downloading' | 'ready' | 'current' | 'error'; version: string; next?: string; percent?: number; error?: string }

export type Person = { name?: string; address?: string }
/**
 * `label` and `color` are what the user set in Dispatch: what to call the account, and its hue; `calendar` the address of
 * its calendars, once Dispatch shows them; `smime` and `pgp` the addresses its S/MIME certificate and its PGP key are for,
 * and whether new mail from them is signed, once it has them.
 */
export type Account = {
  id: string
  kind: 'google' | 'microsoft' | 'password'
  /** A Microsoft shared mailbox's: the ID of the Microsoft account it opens through, which has Full Access to it. */
  via?: string
  /** When Exchange last refused to send from a shared mailbox, until a message from it goes. */
  sendRefused?: string
  /** Since when a shared mailbox's messages go on its behalf, Exchange refusing to send as it, until one goes as it. */
  sendsOnBehalf?: string
  name: string
  email: string
  label?: string
  color?: number | null
  calendar?: string | null
  /** Whether a Google or Microsoft account's tasks are shown; an IMAP account's come with its calendars. */
  tasks?: boolean
  smime?: { addresses: string[]; sign: boolean } | null
  pgp?: { addresses: string[]; sign: boolean } | null
}
/** An account's S/MIME certificate: the addresses it is for, the name in it, who issued it, when it expires. */
export type Certificate = { addresses: string[]; name: string | null; issuer: string | null; expires: string; sign: boolean; keychain?: boolean }
/** A certificate with a private key in the macOS Keychain, which an account can use where it stays. */
export type KeychainIdentity = { id: string; addresses: string[]; name: string | null; issuer: string | null; expires: string }
/** An account's PGP key: its fingerprint, the addresses and name in it, when it was made and expires (null: never). */
export type PgpKey = { fingerprint: string; addresses: string[]; name: string | null; created: string; expires: string | null; sign: boolean }
/**
 * What S/MIME or PGP says of a message: who signed it, and whether the signature holds, and whether it was encrypted and
 * could be opened; `problem` says what is wrong, in a sentence.
 */
export type Security = {
  signed?: { address: string | null; name: string | null; ok: boolean; problem?: string }
  encrypted?: { ok: boolean; problem?: string }
}
/**
 * What Google or Microsoft allows an account besides its mail, by the provider's `scopes` for it; `admin` where only an
 * organisation's admin may allow it.
 */
export type Permission = { id: string; what: string; scopes: string[]; granted: boolean; admin: boolean }
/** A name and address an account sends from: its own, a Gmail "Send mail as" address, or one typed in. */
export type Identity = { name: string; email: string; source: 'account' | 'google' | 'manual' }
/**
 * `parent` is the path of the folder it is in, which need not be listed, and `color` its color, in Gmail or set in Dispatch.
 * A feed, as a folder of the feeds, has its `url`, the `error` its last fetch ended in, and `icon`, the version of its
 * site's icon, when it has one.
 */
/** `builtIn`: for one of the folders Exchange makes in every mailbox, Graph's name for it, such as sentitems. */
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
/** The ID the feeds go by where an account's would: in views, summaries and the folders and unread counts by account. */
export const FEEDS = 'feeds'
/** Contacts, which the sidebar shows as a view of its own, beside the accounts and feeds. */
export const CONTACTS = 'contacts'
/** A feed followed; `folder` is the name of the folder of feeds it is in, or null. */
export type Feed = { id: string; url: string; title: string; siteUrl: string | null; checked: string | null; error: string | null; icon: string | null; folder?: string | null }
/**
 * A calendar shown: an account's (its `source` is the account's ID) or a subscription, whose `url` is its address. `color` is
 * a CSS color, set in Dispatch or by the server; `hidden` calendars are left out of the views.
 */
export type CalendarInfo = { id: string; source: string; name: string; color: string | null; writable: boolean; hidden: boolean; error: string | null; checked: string | null; url?: string }
export type { Occurrence } from './calendar/calendar'
/**
 * A list of tasks (see TASKS.md): an account's, on its CalDAV server, in Google Tasks or in Microsoft To Do, whose `source`
 * is the account's ID; one of Apple's Reminders, on a Mac, whose `source` is 'reminders'; or the one on this Mac, whose
 * `source` is 'local'. `color` is the server's, or Reminders', if it gives one.
 */
export type TaskList = {
  id: string
  source: string
  /** Where its tasks come from. */
  kind: 'local' | 'caldav' | 'google' | 'microsoft' | 'reminders'
  name: string
  color: string | null
  writable: boolean
  /** Left out of the views, in Dispatch alone. */
  hidden: boolean
  /** What it keeps beside a title, notes and a tick: a time on a task's day, whether it is important, steps, a reminder, repeats, and files. */
  keeps: { time: boolean; important: boolean; steps: boolean; reminder: boolean; repeat: boolean; files: boolean }
  error: string | null
  /** Whether changes wait to go to it, as its server can't be reached. */
  waiting?: boolean
}
/** The conversation a task was made from: its Message-ID, and what is known of it, which a list on another Mac may not say. */
export type TaskMail = { messageId: string; accountId: string | null; subject: string | null; from: string | null; date: string | null }
/**
 * A task: `due` a day (YYYY-MM-DD) or an ISO instant, or null; `done` when it was done, or null; `remind` an instant;
 * `repeat` an RRULE of FREQ and INTERVAL, whose next is made once it is done; `parent` the ID of the task it is a step of.
 */
/** A file kept with a task; `taskFileUrl` opens or saves it. */
/** `adding` while its list's server doesn't have it yet. */
export type TaskFile = { id: string; name: string; type: string; size: number; adding?: boolean }
/** `position` is its place in the order the user gave, lower first; null for one never put in order, which comes after, as made. */
export type Task = { id: string; list: string; title: string; notes: string; due: string | null; remind: string | null; repeat: string | null; important: boolean; done: string | null; parent: string | null; created: string; position?: number | null; attachments: TaskFile[]; mail: TaskMail | null }
/** What a task can be given: its fields, and for a change `list`, to move it there. */
export type TaskFields = Partial<Pick<Task, 'title' | 'notes' | 'due' | 'remind' | 'repeat' | 'important' | 'parent'>> & { done?: boolean; list?: string }
/** An occurrence of an event, read in full: who organizes it and comes, and the link to join it online. */
export type CalendarEvent = Omit<Invite, 'method' | 'answer'> & {
  id: string
  calendar: string
  calendarName: string
  url: string | null
  meeting: string | null
  sequence: number
  /** Whether Dispatch can change it, and where its calendar comes from. */
  writable: boolean
  kind: 'subscription' | 'caldav' | 'google' | 'microsoft' | null
  /** How the calendar's owner answered it, when invited; and whether it is their own, which they may change. */
  answer: 'accepted' | 'tentative' | 'declined' | 'needs-action' | null
  mine: boolean
  /** Minutes before it starts that it reminds, each time, [] for never, or null for ten minutes before a timed one; the zone its times were given in. */
  reminders: number[] | null
  timeZone: string | null
  /** How its series repeats, as an RRULE's value; null when it doesn't, or Dispatch can't tell how. */
  repeat: string | null
}
/**
 * An event as made or changed: its times ISO instants, or days (YYYY-MM-DD) all day, the end the day after its last;
 * `reminders` minutes before, each time ([] for none; less than nothing for after an all-day event's midnight), and missing
 * for ten minutes before a timed one; `meeting` asks Google or Microsoft for a Meet or Teams link; `repeat` an RRULE's
 * value, or null for not repeating.
 */
export type EventDraft = {
  summary: string
  location: string
  description: string
  start: string
  end: string
  allDay: boolean
  timeZone?: string
  guests: Person[]
  reminders?: number[]
  meeting?: boolean
  repeat?: string | null
}
/** What following the feeds of an OPML file did. */
export type Imported = { added: number; known: number; failed: { url: string; title: string; error: string }[] }
/**
 * What importing a settings file took: how many settings and templates, how many feeds it followed, the addresses of
 * accounts it has and this Mac doesn't, whose part of it was left out, and the settings as they are now.
 */
export type SettingsImported = { settings: number; templates: number; feeds: number; missing: string[]; shown: Settings }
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
export type Invite = {
  /** REQUEST for an invitation, CANCEL when it is called off, REPLY for a guest's answer, PUBLISH for an event to note. */
  method: string
  uid: string
  summary: string
  location: string
  description: string
  /** An ISO time, or for an all-day event a YYYY-MM-DD, whose end is the day after its last. */
  start: string
  end: string | null
  allDay: boolean
  repeats: boolean
  cancelled: boolean
  organizer: Person | null
  attendees: (Person & { status: string })[]
  /** How the user answered it, from Dispatch or as the invitation says. */
  answer: 'accepted' | 'tentative' | 'declined' | null
  /**
   * Its occurrence in the user's calendar: called off, which the calendar still holds marked so, or for Outlook's mail
   * inviting to a meeting, the one Exchange put there (see `meeting`).
   */
  event?: string
}
/** A file sent with the message; one with a `cid` is an image shown in the text, where its Markdown refers to `cid:` it. */
export type Attachment = { filename: string; contentType: string; content: string; size: number; cid?: string }
export type Draft = {
  accountId: string
  /** The address of the account's identity it goes from, when not the account's own. */
  from?: string
  to: string
  cc: string
  bcc: string
  subject: string
  /** What is written, in Markdown, which goes as HTML beside plain text. */
  text: string
  /** The HTML of the original a reply or forward quotes below the text, where it has some. */
  quote?: string
  inReplyTo?: string
  references?: string[]
  /** The Message-ID of the message a forward passes on, which is marked forwarded once it has gone. */
  forwarding?: string
  /** Set where it passes a message on, which `forwarding` doesn't say of mail without a Message-ID. */
  forward?: boolean
  attachments: Attachment[]
  /** Where the draft is saved in its account's Drafts folder, once it is. */
  saved?: Saved
  /** Set where what is written is newer than the copy in `saved`, as when a message sent is taken back or a draft kept here is opened. */
  newer?: boolean
  /** The ID it is kept by on this Mac while it is written, and until it is sent or in Drafts (see server/mail/kept.js). */
  kept?: string
  /** When the message comes back to the inbox if nobody has answered it by then. */
  remind?: string
  /** Whether it goes signed with the account's certificate, where not as the account's settings say. */
  sign?: boolean
  /** Whether it goes encrypted to its recipients' certificates or PGP keys and the account's. */
  encrypt?: boolean
  /** Its text and files go in files that open with `password`, for people encryption can't reach; never saved with the draft. */
  protect?: { password: string }
  /** Whether it asks for a read receipt, to the address it is from. */
  receipt?: boolean
}
/** Where a draft is saved; `uidvalidity` is the folder's generation the UID was given in. */
export type Saved = { accountId: string; folder: string; uid: number | null; uidvalidity?: string }
/** How to undo a move: the messages, now in `from`, go back to `to`. */
export type Moved = { accountId: string; from: string; to: string; messages: { was: number; uid?: number; messageId: string | null }[] }
export type Contact = { name: string; address: string; weight: number }
/**
 * A group kept among the contacts, a Google label or a CardDAV book's group, as /api/groups lists them: `where` is the
 * account's address or the book's name it is kept in, and its members those with an address.
 */
export type ContactGroup = { id: string; name: string; where: string; members: { name: string; address: string }[]; place: GroupPlace }
/** Where a contact group is kept: a Google account's labels, or a CardDAV book. */
export type GroupPlace = { account: string } | { book: string }
/**
 * An address the mail server sends on to many, as /api/group-addresses lists them: a Microsoft 365 group, an Exchange
 * distribution list, or a group in a company directory; `size` how many are in it, where known.
 */
export type GroupAddress = { address: string; name: string; kind: 'microsoft365' | 'distribution' | 'directory' | 'learnt'; size: number | null }
/**
 * An address book beside the accounts' contacts: a CardDAV one, whose people count as saved contacts, signing in with its
 * own username or a password account's (`account`); or a company's LDAP directory, searched as names are typed. Once read,
 * how many people it has, whether Save to contacts may add to it, or what went wrong.
 */
export type AddressBook = {
  id: string
  kind: 'carddav' | 'ldap'
  name: string
  url: string
  username: string | null
  account: string | null
  base: string | null
  added: string
  count?: number
  writable?: boolean
  error?: string
  checked?: string
}
/**
 * The contacts a Google or Microsoft account comes with, as the Address books sheet lists them: how many addresses, what
 * went wrong reading them, or that the account hasn't allowed Dispatch them (`allowed` false). Null until read.
 */
export type AccountContacts = { account: string; count: number | null; error: string | null; allowed: boolean; checked: string | null }
/** Someone an LDAP directory has, as /api/directory finds them: their addresses, the main first. */
export type DirectoryPerson = { name: string; addresses: string[]; organization: string | null; department: string | null; title: string | null }
export type Snippet = { name: string; text: string }
/**
 * A message saved to start others from, typed as `;` and its name, as a snippet is: its recipients, subject, text and
 * files, and the account and address it was from. Listed without what its files hold, which /api/templates/:id has.
 */
export type Template = Pick<Draft, 'from' | 'to' | 'cc' | 'bcc' | 'subject' | 'text' | 'attachments'> & { id: string; name: string; accountId?: string }
export type TemplateInfo = Omit<Template, 'attachments'> & { attachments: Omit<Attachment, 'content'>[] }
export type ListOrder = 'newest' | 'oldest'
/** What a click on a feed's item does: reads it in Dispatch, or opens the page it is about. */
export type FeedClick = 'read' | 'page'
export type Settings = {
  /** Opt-in download of a public phishing feed for local URL matching. */
  linkSafety?: boolean
  imagesFrom?: string[]
  /** Messages whose warning notes were dismissed; listed URLs still ask before opening. */
  dismissedWarnings?: string[]
  /** Senders trusted from a warning in the reader, whose mail is warned of only where it couldn't be confirmed as theirs or forwards a doubtful message. */
  trustedSenders?: string[]
  /** By account ID, or by account ID and an identity's address, as `${accountId} ${email}`, for one that differs. */
  signatures?: Record<string, string>
  /** Addresses typed in to send from, by account ID. */
  identities?: Record<string, { name: string; email: string }[]>
  snippets?: Snippet[]
  /** The language Dispatch shows in, Settings → General; the system's unless set. */
  language?: 'system' | 'en' | 'de'
  /**
   * Whether the sidebar is hidden, which accounts' folders it folds away, the order accounts and folders were dragged into,
   * and whether its Add account line, there without All accounts, was dismissed.
   */
  sidebar?: { hidden?: boolean; collapsed?: string[]; accounts?: string[]; folders?: Record<string, string[]>; addDismissed?: boolean }
  /** The sizes dragged at the panels' edges, in pixels; what is left out has its standard size. */
  sizes?: Sizes
  /** Whether the person panel is hidden where there is room for it. */
  person?: { hidden?: boolean }
  /** When an opened message is marked read: as it opens, unless 'later', once it has been open three seconds, or 'never'. */
  markRead?: 'open' | 'later' | 'never'
  /** What to do when mail asks for a read receipt: ask, unless 'always' send one where that is safe, or 'never'. */
  receipts?: 'ask' | 'always' | 'never'
  /** Whether Dispatch looks for updates by itself, and downloads them; on unless false. Only where it updates itself. */
  autoUpdate?: boolean
  /** What the Dock shows of unread mail in the inboxes: the count, unless 'dot' or 'none'. */
  badge?: 'count' | 'dot' | 'none'
  /** Settings → Notifications; see server/notifications.js. */
  notifications?: Notifications
  /** Whether the composer underlines misspelled words, with suggestions on a right-click: Settings → Writing. On unless turned off. */
  spellcheck?: boolean
  /** How many days the copy on this Mac keeps the text and HTML of mail, and the images in its parts: Settings → Advanced. 365 unless set; 0 is all of it. */
  keepMail?: number
  /**
   * How many days the copy keeps mail as it came, attachments and all, so it opens offline in full: Settings → Advanced.
   * 90 unless set, and no more than keepMail; 0 is none.
   */
  keepOriginals?: number
  /** How many seconds Z can take a message back after Send; 5 unless set. */
  undoSend?: number
  /** Whether feeds show, in the sidebar and the palette, and are fetched: Settings → Feeds. The server says, set or not. */
  feeds?: boolean
  /** Whether a feed's item's page opens in the browser behind Dispatch, without bringing the browser forward. */
  feedsBehind?: boolean
  /** The order mail lists in, newest first unless 'oldest': Settings → General, and ⌘K. */
  listOrder?: ListOrder
  /** Whether the mail kept on this Mac goes into Spotlight: Settings → General. Off unless set. */
  spotlight?: boolean
  /** The tours taken at least once, by name ('window', 'ai'), which Settings then no longer offers. */
  toursTaken?: string[]
  /** The order feeds list in, newest first unless 'oldest': Settings → Views → Feeds, and ⌘K. */
  feedOrder?: ListOrder
  /** What a click on a feed's item does, 'read' it here unless 'page': Settings → Feeds. */
  feedClick?: FeedClick
  /** Whether Calendar and People show, in the sidebar and the palette: Settings → Views. On unless turned off. */
  calendar?: boolean
  /** Whether tasks show in the calendar and the day beside the mail, on their day. On unless turned off. */
  calendarTasks?: boolean
  /** Whether Tasks show, in the sidebar, the palette and beside the mail: Settings → Views. On unless turned off. */
  tasks?: boolean
  people?: boolean
  /** Who is blocked, by address, with the filter made for it in each account; see server/mail/block.js. */
  blocked?: Record<string, { accountId: string; id: string }[]>
  appearance?: Appearance
  /** The keyboard shortcuts given other keys than their own in Settings → Shortcuts, by shortcut; see keys.ts. */
  keys?: Record<string, string[]>
  /** Settings → AI, as the server shows it; it changes through PUT /api/ai, not with the rest. */
  ai?: AiState
  /** Settings → Writing → Dictation, as the server shows it; it changes through PUT /api/voice, not with the rest. */
  voice?: VoiceState
  /** The searches kept by a name, in the sidebar under Searches and in ⌘K, in the order they were saved. */
  searches?: SavedSearch[]
  /** The searches typed lately, newest first, suggested below the search field. */
  recentSearches?: string[]
  /** Where the splits of the inbox show: as tabs above the list, unless 'sidebar', under Inbox in the sidebar. */
  splitsShown?: 'tabs' | 'sidebar'
}
/**
 * A search kept by a name: the words searched for, and the list they were searched in, an account's, a folder or all accounts'.
 * One saved in an inbox may `split` it: the mail it finds there leaves the inbox's own list for one of its own, which tells
 * of new mail and counts in the Dock only with `notify`. See server/mail/splits.js.
 */
export type SavedSearch = { id: string; name: string; query: string; account?: string; folder?: string; role?: string; split?: boolean; notify?: boolean }
/**
 * Which new mail notifies: on, with a sound, from everyone, in every account but those `left` out, unless set otherwise;
 * with `from` 'people', only mail from someone the user has written to.
 */
export type Notifications = {
  on?: boolean
  sound?: boolean
  from?: 'everyone' | 'people' | 'vips'
  left?: string[]
  tasksAt?: string | null
  /** Whether a notification shows the start of the message; on unless false. */
  preview?: boolean
  /** The addresses, lowercased, whose mail always notifies. */
  vips?: string[]
}
/** The sidebar's width, the list's beside the reader or its height above it, and the person panel's and the day's widths. */
export type Sizes = { sidebar?: number; list?: number; listHeight?: number; person?: number; day?: number; event?: number; tasks?: number }
/**
 * The Dispatch server this Mac is linked to (see server/link.js): its address, whether it answered when last asked and
 * when, why not, how many accounts and jobs it holds, and how many jobs wait here to be handed to it.
 */
export type ServerState =
  | { linked: false }
  | { linked: true; url: string; public: string | null; reachable: boolean | null; error: string | null; at: string | null; accounts: number; jobs: number; waiting: number }
/**
 * Settings → Booking (see AVAILABILITY.md): `hours` by weekday, 0 Sunday, wall times; `daysOff` days, YYYY-MM-DD; `notice`,
 * `lengths` and `gap` in minutes, `ahead` in days; `busy` whether a calendar counts, where it differs from the
 * default, which is that one shown counts and a hidden one doesn't, so a calendar added later follows it; `bookedIn` the one
 * a booking goes into; `title` with {name} for the booker's; `place` 'meeting' for a Meet or Teams link, else where.
 */
export type BookingSettings = {
  hours: Record<number, [string, string][]>
  daysOff: { from: string; to: string }[]
  notice: number
  ahead: number
  perDay: number | null
  lengths: number[]
  gap: number
  busy: Record<string, boolean>
  bookedIn: string | null
  title: string
  place: string
  notes: string
  name: string
  line: string
}
/** Booking, once there is a server with a public address: the settings, the user's own link, and each account's main calendar. */
export type BookingState =
  | { available: false }
  | { available: true; settings: BookingSettings; personal: { id: string; open: boolean }; url: string; main: Record<string, string> }
/**
 * A link for one message, open until `until`, for meetings of `length` minutes on `days` (all, when none), sent `to`, booked
 * into `calendar`, or Settings → Booking's when null.
 */
export type BookingLink = { id: string; url: string; made: string; until: string; length: number; days: string[]; to: string[]; calendar: string | null }
/** What the picker shows: the free times, what is busy, the hours by weekday and the zone they are in. */
export type FreeTimes = { free: { start: string; end: string }[]; busy: { start: string; end: string; allDay: boolean }[]; hours: Record<number, [string, string][]>; zone: string }
export type AiProvider = 'anthropic' | 'openai' | 'gemini' | 'other'
/**
 * Settings → AI: the provider and model, `url` for another server, `style` (how the user writes), the account IDs `left` out,
 * the key's last four characters, whether it can be asked, and the tokens of this month.
 */
export type AiState = {
  on: boolean
  provider: AiProvider | null
  model: string | null
  /** A cheaper model for summaries and search, else `model` does them. */
  quick: string | null
  url: string | null
  style: string
  left: string[]
  key: string | null
  ready: boolean
  /** The model each of `model` and `quick` stands for now, where it is a family such as "Opus"; null where it is an ID. */
  resolved: { model: string | null; quick: string | null }
  /**
   * The month's use, in tokens and at list prices in dollars, in all and by model (null for use counted before models
   * were); `cost` is null for a model whose price isn't known, and `priced` says whether every model's is.
   */
  usage: { input: number; output: number; cost: number; priced: boolean; models: { model: string | null; input: number; output: number; cost: number | null }[] }
}
export type VoiceEngine = 'apple' | 'whisper' | 'provider'
export type SpeechProvider = 'groq' | 'mistral' | 'openai' | 'other'
export type VoiceLanguage = 'en' | 'de'
/** What a language's model is on this Mac, for Apple's recognition. */
export type ModelStatus = 'installed' | 'downloadable' | 'downloading' | 'unsupported' | 'settings'
/**
 * Settings → Writing → Dictation, as server/voice/voice.js says: on, the two languages, the engine used and those there are,
 * Apple's recognition as it stands, Whisper's model and which are downloaded, the speech provider with the end of its key
 * (or Settings → AI's, `borrowed`), Tidy up, spoken commands, the seconds sent
 * to a provider this month, and what stands between the user and dictating, `needs`, with `why` in words.
 */
export type VoiceState = {
  on: boolean
  languages: VoiceLanguage[]
  engine: VoiceEngine | null
  engines: { apple: boolean; whisper: boolean }
  apple: { authorized: string; locales: Record<string, ModelStatus>; recognizer: 'analyzer' | 'recognizer' } | null
  model: 'turbo' | 'small'
  models: Record<'turbo' | 'small', { size: number; here: boolean }>
  provider: SpeechProvider | null
  providerModel: string | null
  url: string | null
  key: string | null
  borrowed: boolean
  tidy: 'ask' | 'always'
  commands: boolean
  usage: number
  needs: null | 'choice' | 'download' | 'provider' | 'helper'
  why: string | null
}
/** A file someone and you sent each other, with the message it came with. */
export type PersonFile = { name: string; size: number; type: string; date: string; fromYou: boolean; message: Summary }
/** Who someone is and what you have to do with each other, as /api/person answers; see PERSON.md. */
export type PersonInfo = {
  address: string
  name: string
  /** Their other addresses. */
  addresses: string[]
  organization: string | null
  title: string | null
  department: string | null
  /** Whether an account has them among its saved contacts. */
  saved: boolean
  /** Their address's domain, unless it is free mail. */
  domain: string | null
  /** Whether everything from them came from a list or a machine. */
  bulk: boolean
  count: number
  since: string | null
  fromThem: { count: number; last: string | null }
  fromYou: { count: number; last: string | null }
  /** Newest first, each by its newest message, with what the reader finds it by. */
  conversations: { latest: Summary; count: number; threadId: string | null; ids: string[] }[]
  files: PersonFile[]
  /** Their offset from UTC, "+0200", as their newest message that gives one gave it; for the time where they are. */
  zone: string | null
  /** When that message was sent. */
  zoneAt: string | null
  /** Until every account's inbox is in the copy on this Mac, there may be more. */
  syncing: boolean
  /**
   * For a group address (see groups.ts): what it is, how many are in it, and where a directory says, who (the first 50)
   * and whether you are; null where that isn't known.
   */
  /** For a group address: what it is, how many and who are in it, whether you are; `allow`, the account an admin may let read its members. */
  group?: { kind: GroupAddress['kind']; size: number | null; members: { name: string; address: string }[] | null; you: boolean | null; allow?: string } | null
}
/** Someone you have mail with, or a contact saved in Google, as /api/people lists them for Contacts. */
export type Correspondent = {
  address: string
  name: string
  organization: string | null
  title: string | null
  /** Their address's domain, unless it is free mail. */
  domain: string | null
  /** Whether a Google account, Outlook or a CardDAV address book has them among its saved contacts. */
  saved: boolean
  /** Found in a company directory as People was filtered, with no mail or saved contact. */
  directory?: boolean
  count: number
  fromYou: number
  fromThem: number
  /** When the last mail went either way; null for a saved contact without any. */
  last: string | null
}
/** What waits: snoozed conversations, by the messages in their Snoozed folder, and mail to send later. */
/** A draft kept on this Mac that Drafts has not taken yet, and why not, if it refused; see server/mail/kept.js. */
export type KeptDraft = { id: string; accountId: string; to: string; subject: string; at: string; error: string | null }
export type Scheduled = {
  snoozed: { id: string; at: string; accountId: string; folder: string; messages: { uid?: number; messageId: string | null }[] }[]
  /**
   * `error` says why a message due already has not gone yet; it is tried again each minute. `soon`: sent while its
   * server could not be reached, it goes as soon as the server answers.
   */
  sends: { id: string; at: string; accountId: string; to: string; subject: string; error: string | null; soon?: boolean }[]
}
/** The accounts whose servers can't be reached, and what waits to be done to their mail once they can, oldest first. */
// `wakes`: a snoozed conversation coming back, which can't be called off.
export type Outbox = { offline: string[]; waiting: { id: string; accountId: string; at: string; what: string; wakes?: boolean }[] }
/** A sent message that comes back to the inbox at `at` unless someone answers it. */
export type Reminder = { id: string; at: string; accountId: string; to: string; subject: string }
/** A muted conversation, by the host's thread ID or the Message-IDs of its messages and of those they answer. */
export type MailingList = { id: string; name: string; post?: string }
/** A muted conversation, or with `list` a muted mailing list, by its List-Id, and its `name`. */
export type Muted = { accountId: string; threadId: string | null; ids: string[]; list?: string; name?: string }
/** A conversation a saved draft answers: by the Message-IDs it answers, and the host's thread ID where it has one. */
export type DraftReply = { threadId: string | null; ids: string[] }
/** Where each account's next page starts: a message number on the server, or `cache:` and how many loaded from the copy. */
export type Cursor = Record<string, number | string>
/** `deeper` when the server may find more for a search than the copy on this Mac did, which `deep` asks it for. */
/** A page of a list; `left`, how many come after it, where the server can say. */
export type Page = { messages: Summary[]; cursor: Cursor | null; errors: { email: string; error: string }[]; deeper?: boolean; left?: number }

// The window that opens the UI passes the server's token once in the URL; it is kept for the session and dropped from the address.
const token = new URLSearchParams(location.search).get('token') ?? sessionStorage.getItem('token') ?? ''
sessionStorage.setItem('token', token)
/** In a draft's window of its own, the ID the server knows the window by; it stays in the address. See ComposeWindow. */
export const draftWindow = new URLSearchParams(location.search).get('window')
/** In the app's main windows, the ID the server knows each by, to tell one alone what to do; it stays in the address too. */
export const mainWindow = new URLSearchParams(location.search).get('main')
/**
 * A window opened at one thing, a conversation, the calendar, Tasks, People or a folder: it shows that alone, without the
 * sidebar; kept in the address too.
 */
export const focusedWindow = Boolean(mainWindow) && new URLSearchParams(location.search).get('focus') === '1'
history.replaceState(
  null,
  '',
  draftWindow
    ? `${location.pathname}?window=${encodeURIComponent(draftWindow)}`
    : mainWindow
      ? `${location.pathname}?main=${encodeURIComponent(mainWindow)}${focusedWindow ? '&focus=1' : ''}`
      : location.pathname,
)

export async function api<T = unknown>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  // `access`: Google or Microsoft has not allowed what was asked yet; signing in again for `permission` may. `servers`: a
  // server being added isn't there or doesn't answer, so its settings are what to check. `privacy`: macOS refused what
  // was asked, which only System Settings → Privacy & Security allows now.
  if (!response.ok) throw Object.assign(new Error(data.error ?? `${response.status} ${response.statusText}`), {
      access: data.access as Account['kind'] | undefined,
      permission: data.permission as string | undefined,
      servers: data.servers as boolean | undefined,
      privacy: data.privacy as boolean | undefined,
    })
  return data as T
}

/** A line of what the AI routes stream: text as the model writes it, or what else they say, such as Ask's sources. */
export type StreamPart = { text?: string; error?: string; kept?: boolean; queries?: string[]; followed?: string[]; sources?: { summary: Summary; query: string }[] }

/**
 * What the server writes as it comes, a line of JSON each, as /api/ai/write and the other AI routes answer: `onText` gets
 * each piece of text, and with it the whole line, which may say more; { error } throws. Aborting `signal` stops it, and the
 * server stops the model.
 */
export async function apiStream(path: string, body: unknown, signal: AbortSignal, onText: (text: string, part: StreamPart) => void): Promise<void> {
  const response = await fetch(`/api/${path}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `${response.status} ${response.statusText}`)
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (signal.aborted) return
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = done ? '' : lines.pop()!
    for (const line of lines.filter((l) => l.trim())) {
      const part = JSON.parse(line) as StreamPart
      if (part.error) throw new Error(part.error)
      onText(part.text ?? '', part)
    }
    if (done) return
  }
}

/**
 * Each line of JSON the server writes as it comes, as dictation's routes answer, to `onLine`, errors among them: a session
 * goes on after a phrase that wasn't heard. A refusal throws, with what must happen first as `needs`.
 */
export async function apiLines<T>(path: string, body: unknown, signal: AbortSignal, onLine: (line: T) => void): Promise<void> {
  const response = await fetch(`/api/${path}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!response.ok) {
    const refused = await response.json().catch(() => ({}))
    throw Object.assign(new Error(refused.error ?? `${response.status} ${response.statusText}`), { needs: refused.needs })
  }
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (signal.aborted) return
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = done ? '' : lines.pop()!
    for (const line of lines.filter((l) => l.trim())) onLine(JSON.parse(line) as T)
    if (done) return
  }
}

/** Posts bytes as they are, such as a piece of dictation's audio. */
export async function apiBytes(path: string, bytes: ArrayBuffer): Promise<void> {
  const response = await fetch(`/api/${path}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/octet-stream' }, body: bytes })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `${response.status} ${response.statusText}`)
}

/** A file the server makes, such as a PDF, from what is posted. */
export async function apiFile(path: string, body: unknown): Promise<Blob> {
  const response = await fetch(`/api/${path}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `${response.status} ${response.statusText}`)
  return response.blob()
}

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

/** The colors a folder can have, as Gmail has them for labels: `color` is Gmail's, `shown` what Dispatch draws, stronger so it reads on white. */
export const FOLDER_COLORS = [
  { color: '#fb4c2f', shown: '#e03a22', name: phrase('Red') },
  { color: '#ffad47', shown: '#f08a00', name: phrase('Orange') },
  { color: '#fad165', shown: '#e5a800', name: phrase('Yellow') },
  { color: '#16a766', shown: '#0f9d58', name: phrase('Green') },
  { color: '#2da2bb', shown: '#1a8fa6', name: phrase('Teal') },
  { color: '#4a86e8', shown: '#2f6fe0', name: phrase('Blue') },
  { color: '#a479e2', shown: '#8a4fd6', name: phrase('Purple') },
  { color: '#f691b3', shown: '#e8548a', name: phrase('Pink') },
  { color: '#999999', shown: '#7a7a7a', name: phrase('Gray') },
]

/** A folder's color as drawn: the stronger one for a color it can have, else the color itself. */
export const shownColor = (color?: string) => (color ? (FOLDER_COLORS.find((c) => c.color === color)?.shown ?? color) : undefined)

export const query = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(params).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]) => [k, String(v)])).toString()

export const taskFileUrl = (id: string) => `/api/tasks/files/${encodeURIComponent(id)}?${query({ token })}`

export const attachmentUrl = (m: Summary, index: number) =>
  `/api/attachment?${query({ account: m.accountId, folder: m.folder, uid: m.uid, index, token })}`

/**
 * A message as an .eml file to save, named after its subject. With `key`, the server's key for mail dragged out to the
 * Finder, it is a whole address the browser fetches without the token.
 */
export const emlUrl = (m: Summary, key?: string) =>
  `${key ? location.origin : ''}/api/eml?${query({ account: m.accountId, folder: m.folder, uid: m.uid, ...(key ? { key } : { token }) })}`
/**
 * A message as an .eml file, fetched before it is saved, so that an error says why rather than being saved as a file;
 * named as the server names it, after its subject.
 */
export async function emlFile(m: Summary): Promise<{ blob: Blob; name: string }> {
  const response = await fetch(emlUrl(m))
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `${response.status} ${response.statusText}`)
  const disposition = response.headers.get('content-disposition') ?? ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
  const name = encoded ? decodeURIComponent(encoded) : (/filename="([^"]*)"/i.exec(disposition)?.[1] ?? 'Message.eml')
  return { blob: await response.blob(), name }
}
/** A folder as an mbox file to save, named `name`; `key` as for emlUrl. */
export const mboxUrl = (of: { account: string; folder: string; name: string }, key?: string) =>
  `${key ? location.origin : ''}/api/mbox?${query({ ...of, ...(key ? { key } : { token }) })}`

/**
 * These messages as an mbox file to save, named `name`; `key` as for emlUrl. They are handed to the server first, as
 * there may be more than an address can name: the address has them once `ready` has.
 */
export function mboxOf(messages: Summary[], name: string, key?: string) {
  const selection = crypto.randomUUID()
  const ready = api('mbox', { selection, items: messages.map((m) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid })) })
  return { url: `${key ? location.origin : ''}/api/mbox?${query({ selection, name, ...(key ? { key } : { token }) })}`, ready }
}

/**
 * Imports a file of mail, .eml, .emlx, mbox, or Outlook's .pst or .olm, into a folder; says how many messages went in,
 * were there already or were refused, and for Outlook's, the folder made for it and the one in it that took the most.
 */
export async function importMail(account: string, folder: string, file: File): Promise<{ imported: number; skipped: number; failed: number; folder?: string; shown?: string }> {
  const response = await fetch(`/api/import?${query({ account, folder, name: file.name })}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/octet-stream' }, body: file })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error ?? `${response.status} ${response.statusText}`)
  return data
}

/** The picture of whoever has `address`, where one of the Google accounts knows it; else the server answers 404. */
export const pictureUrl = (address: string) => `/api/picture?${query({ address, token })}`
/** A feed's site's icon, by the version `list` gives, so that a new one is fetched anew. */
export const feedIconUrl = (id: string, version: string) => `/api/feeds/${encodeURIComponent(id)}/icon?${query({ v: version, token })}`
/** The feeds as an OPML file to save. */
export const opmlUrl = () => `/api/feeds/opml?${query({ token })}`
/** The settings as a file to take to another Mac; see server/settings-file.js. */
export const settingsFileUrl = () => `/api/settings/file?${query({ token })}`

/** The server's news as it happens: new mail, and a notification clicked. */
export const events = (window?: string) => new EventSource(`/api/events?${query({ token, ...(window ? { window } : mainWindow && { main: mainWindow }) })}`)

export const itemOf = (m: Summary) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid, messageId: m.messageId })

/** The colors an account can have, as hues, which the avatars' saturation and lightness make fit either scheme. */
export const COLORS = [
  { hue: 215, name: phrase('Blue') },
  { hue: 185, name: phrase('Teal') },
  { hue: 145, name: phrase('Green') },
  { hue: 45, name: phrase('Yellow') },
  { hue: 25, name: phrase('Orange') },
  { hue: 355, name: phrase('Red') },
  { hue: 320, name: phrase('Pink') },
  { hue: 265, name: phrase('Purple') },
]

/** An account's hue: the one picked for it, else one of the colors chosen by its ID, so it stays the same. */
export const hueOf = (a: Account) => a.color ?? COLORS[[...a.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % COLORS.length, 0)].hue

/** What an account is called where there is room: its label, else its address. */
export const accountName = (a: Account) => a.label || a.email

/** What an account is called where there is little: its label, else its domain, or its address when another account shares the domain. */
export function shortName(a: Account, accounts: Account[]) {
  if (a.label) return a.label
  const domain = a.email.split('@')[1]
  return accounts.filter((b) => b.email.endsWith(`@${domain}`)).length > 1 ? a.email : domain
}

export const displayName = (p: Person) => p.name || p.address || 'Unknown'
export const formatPerson = (p: Person) => (p.name ? `${/[,;:@<>"()[\]\\]/.test(p.name) ? `"${p.name.replace(/(["\\])/g, '\\$1')}"` : p.name} <${p.address}>` : (p.address ?? ''))
