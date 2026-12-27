// Mail's routes (server/routes/mail.ts): folders, mailbox settings, lists, reading, and actions on messages.
import * as v from 'valibot'
import { Booked } from './bookings.ts'
import { Invite, MeetingLookup } from './calendar.ts'
import { made, nothing, type Contracts } from './contract.ts'
import { MessageAt } from './files.ts'
import { deletesForGood } from '../mail/foldernames.ts'
import { Person } from './person.ts'

/**
 * `parent` is the path of the containing folder (which need not be listed); `color` is set in Gmail or in Dispatch. A
 * feed, listed as a folder of feeds, has its `url`, the `error` from its last fetch, and `icon` (the version of its
 * site's icon) when it has one. `builtIn` marks a folder Exchange creates in every mailbox, with Graph's name for it
 * (e.g. sentitems).
 */
export const Folder = v.object({
  path: v.string(),
  name: v.string(),
  role: v.nullable(v.string()),
  builtIn: v.optional(v.string()),
  parent: v.optional(v.nullable(v.string())),
  color: v.optional(v.string()),
  url: v.optional(v.string()),
  error: v.optional(v.nullable(v.string())),
  icon: v.optional(v.nullable(v.string())),
  /** For a feed, whether its items show the whole article from their pages. */
  articles: v.optional(v.boolean()),
  /** Set on a folder another user shares: `owner` is whose it is (null for public folders), `inbox` whether it is their inbox, `role` its role in their mailbox. */
  shared: v.optional(v.object({ owner: v.nullable(v.string()), inbox: v.boolean(), role: v.optional(v.nullable(v.string())) })),
  /** For a shared folder, the user's rights as RFC 4314 letters, or null when the server doesn't say. */
  rights: v.optional(v.nullable(v.string())),
})
export type Folder = v.InferOutput<typeof Folder>

/** An account's folders, as listed. */
export class Folders {
  readonly all: Folder[]

  constructor(all: Folder[]) {
    this.all = all
  }

  byRole(role: string) {
    return this.all.find((f) => f.role === role)
  }

  withRole(role: string) {
    return this.all.filter((f) => f.role === role)
  }

  at(path: string) {
    return this.all.find((f) => f.path === path)
  }

  roleOf(path: string) {
    return this.at(path)?.role ?? null
  }

  destinationFrom(path: string, role: string) {
    const from = this.at(path)
    if (role === 'trash' && deletesForGood(from)) return from
    if (from?.shared) return this.all.find((f) => f.shared && f.shared.owner === from.shared?.owner && f.shared.role === role)
    return this.byRole(role) ?? (role === 'archive' ? this.byRole('all') : undefined)
  }
}

const FolderList = made(v.array(Folder), Folders)

export const Summary = v.object({
  id: v.string(),
  accountId: v.string(),
  folder: v.string(),
  uid: v.number(),
  messageId: v.nullable(v.string()),
  parents: v.array(v.string()),
  threadId: v.nullable(v.string()),
  from: Person,
  to: v.array(Person),
  subject: v.string(),
  date: v.string(),
  /** When it returned from snoozing; the list orders it by this instead of its date. */
  woke: v.nullable(v.string()),
  seen: v.boolean(),
  starred: v.boolean(),
  draft: v.boolean(),
  /** Whether the user has answered it (its \\Answered flag, set by Dispatch and other mail apps when replying). */
  answered: v.optional(v.boolean()),
  /** Whether the user has forwarded it (its $Forwarded flag). */
  forwarded: v.optional(v.boolean()),
  /** Whether it came through a mailing list or was sent by a machine. */
  bulk: v.optional(v.boolean()),
  /** In search results, how well the user knows its sender: 1 written to or the user themself, 0 not, -1 bulk. Search ranks by it. */
  known: v.optional(v.number()),
  /** On Gmail, the user's own labels on it, as their folder paths. */
  labels: v.optional(v.array(v.string())),
  snippet: v.string(),
  /** In search results, the file whose text has words sought that the message itself doesn't; `snippet` is then from it. */
  foundIn: v.optional(v.object({ name: v.string(), type: v.string() })),
  /** The files it holds, by name, from its structure; none until the server has said. */
  files: v.optional(v.array(v.object({ name: v.string(), size: v.number(), type: v.string() }))),
  /** For a forward, who the forwarded mail is from. */
  origin: v.optional(Person),
  /** For a feed item: its feed's ID and the page it is about. */
  feed: v.optional(v.string()),
  link: v.optional(v.nullable(v.string())),
  /** For a feed item that is a post about a page elsewhere: that page (`link` is the post's). */
  external: v.optional(v.nullable(v.string())),
  /** For a feed item: how many times its feed corrected it, so a copy kept from before is fetched again. */
  version: v.optional(v.number()),
  /** The page on its sender's site that it points to (like Gmail's buttons), once its HTML is in the local copy. */
  action: v.optional(v.nullable(v.object({ name: v.string(), url: v.string() }))),
})
export type Summary = v.InferOutput<typeof Summary>

/** A mailing list: its List-Id, name, and the address that posts to it where it takes mail. */
export const MailingList = v.object({ id: v.string(), name: v.string(), post: v.optional(v.string()) })
export type MailingList = v.InferOutput<typeof MailingList>

/**
 * S/MIME or PGP results for a message: who signed it and whether the signature holds, and whether it was encrypted and
 * could be opened. `problem` is a one-sentence explanation of what is wrong.
 */
export const Security = v.object({
  signed: v.optional(v.object({ address: v.nullable(v.string()), name: v.nullable(v.string()), ok: v.boolean(), problem: v.optional(v.string()) })),
  encrypted: v.optional(v.object({ ok: v.boolean(), problem: v.optional(v.string()) })),
})
export type Security = v.InferOutput<typeof Security>

/**
 * A read receipt: whose mail app reports what became of one of the user's messages: `displayed` (opened), `deleted`
 * (unopened), or `dispatched`/`processed` (passed on or handled without showing it); and which message it was.
 */
export const Receipt = v.object({
  by: v.string(),
  disposition: v.string(),
  original: v.nullable(v.object({ messageId: v.nullable(v.string()), subject: v.string(), date: v.nullable(v.string()) })),
})
export type Receipt = v.InferOutput<typeof Receipt>

/** A delivery report: the addresses a message couldn't be delivered to (or not yet) and the original message. */
export const Bounce = v.object({
  /** Whether every address is still being retried. */
  delayed: v.boolean(),
  recipients: v.array(
    v.object({
      address: v.string(),
      action: v.picklist(['failed', 'delayed']),
      /** The enhanced status code, e.g. 5.1.1. */
      status: v.string(),
      /** The reason category (worded in Bounce.tsx); null when the code doesn't say. */
      reason: v.nullable(v.picklist(['address', 'domain', 'moved', 'off', 'full', 'large', 'silent', 'late', 'refused', 'unproven'])),
      /** What their server said, in its own words; '' for nothing. */
      said: v.string(),
    }),
  ),
  original: v.nullable(v.object({ subject: v.string(), date: v.nullable(v.string()), messageId: v.nullable(v.string()), to: v.array(Person), uid: v.nullable(v.string()) })),
  /**
   * The calendar event whose invitation bounced; `booking` is the token of a booking made through the user's own booking
   * link, which cancelling uses.
   */
  invitation: v.nullable(v.object({ id: v.string(), calendar: v.string(), uid: v.string(), summary: v.string(), start: v.string(), end: v.string(), allDay: v.boolean(), booking: v.nullable(v.string()) })),
})
export type Bounce = v.InferOutput<typeof Bounce>

export const UnsafeLink = v.object({ href: v.string(), url: v.string(), source: v.literal('PhishTank'), checked: v.number(), expires: v.number() })
export type UnsafeLink = v.InferOutput<typeof UnsafeLink>

export const Message = v.object({
  subject: v.string(),
  from: Person,
  /** Who actually sent it on behalf of the From address when they differ (its Sender: header), e.g. a shared-mailbox member. */
  by: v.optional(Person),
  replyTo: v.array(Person),
  to: v.array(Person),
  cc: v.array(Person),
  /** Blind-copied recipients; only the sender's own copy has them. */
  bcc: v.optional(v.array(Person)),
  /** The address it reached (its Delivered-To header) when none of To, Cc and Bcc names it, as for a list or a forward. */
  deliveredTo: v.optional(Person),
  date: v.string(),
  messageId: v.optional(v.string()),
  references: v.array(v.string()),
  html: v.nullable(v.string()),
  text: v.string(),
  /** The language tag of what it says itself, without what it quotes, when there is enough of it to tell. */
  language: v.optional(v.string()),
  /** `locked`: password-protected, so its content hasn't been checked. */
  attachments: v.array(v.object({ index: v.number(), filename: v.string(), contentType: v.string(), size: v.number(), locked: v.optional(v.boolean()), pages: v.optional(v.number()) })),
  /**
   * Whether it came through a list that says how to unsubscribe: `one-click` where its sender is confirmed and the list
   * takes a one-click unsubscribe, which marking it spam does too.
   */
  unsubscribe: v.picklist(['none', 'offered', 'one-click']),
  /** The mailing list it came through (List-Id) and, if the list takes mail, its posting address (List-Post). */
  list: v.optional(MailingList),
  /** The calendar invitation it carries, or an answer to one. */
  invite: v.optional(v.nullable(Invite)),
  /**
   * A meeting that it invites to or says was cancelled, to look up (`meeting`): the event named by a cancelling
   * invitation or, for Outlook's mail (which carries no invitation), its Message-ID (how Exchange knows it), title and organizer.
   */
  meeting: v.optional(MeetingLookup),
  /** For a bounce: to whom it couldn't be delivered and why. */
  bounce: v.optional(v.nullable(Bounce)),
  /** For a returned read receipt: who opened which message. */
  receipt: v.optional(Receipt),
  /**
   * Set when it asks for a read receipt that has not been sent or refused: the address to send it to, and whether to send
   * without asking (receipts set to Always; see server/mail/receipts.ts).
   */
  asksReceipt: v.optional(v.object({ address: v.string(), name: v.string(), auto: v.boolean() })),
  /** Reasons it may not be from whom it claims, one sentence each; absent for nearly all mail. */
  hints: v.optional(v.array(v.string())),
  /** The `hints` that still apply when the user trusts the sender: it couldn't be confirmed, or what a message forwarded in it claims. */
  whenTrusted: v.optional(v.array(v.string())),
  /** Links whose visible text is an address on a different site than they go to (`says`, `goes`: the two sites). */
  deceptive: v.optional(v.array(v.object({ href: v.string(), says: v.string(), goes: v.string() }))),
  unsafeLinks: v.optional(v.array(UnsafeLink)),
  mark: v.optional(v.object({ domain: v.string(), evidence: v.literal('receiver-bimi') })),
  /** For S/MIME or PGP signed or encrypted mail: what that reports. */
  security: v.optional(Security),
  /** For a feed item: the page it is about. */
  link: v.optional(v.nullable(v.string())),
  /** For a feed item that is a post about a page elsewhere (like Daring Fireball's linked posts): that page; `link` is the post's. */
  external: v.optional(v.nullable(v.string())),
  /** For a feed item: its article is still being fetched; what the feed sent shows until `whole` is requested. */
  fetching: v.optional(v.boolean()),
  /** For a feed item: its article could not be fetched, and is tried again when the item is next asked for. */
  articleFailed: v.optional(v.boolean()),
  /** The page on its sender's site that it points to (like Gmail's buttons), with the sender's name for it (or ''). */
  action: v.optional(v.nullable(v.object({ name: v.string(), url: v.string() }))),
  /** The one-time code it carries (sign-in or verification), to copy. */
  code: v.optional(v.string()),
  ...v.partial(Booked).entries,
  /**
   * For mail of a Google account that arrived a few minutes ago: until when Gmail may still add what it books to the
   * calendar. Adding it before then could add it twice.
   */
  gmailAdds: v.optional(v.string()),
  /** Read from the local copy while its server is unreachable, without formatting or attachments. */
  offline: v.optional(v.boolean()),
})
export type Message = v.InferOutput<typeof Message>

/** A message moved: its UID before (`was`) and where it is now, if known yet. */
const MovedMessage = v.object({ was: v.number(), uid: v.optional(v.nullable(v.number())), messageId: v.nullable(v.string()) })
/** A conversation snoozed in Snoozed: when it wakes, the folder it then goes `to`, and what recognizes replies to it. */
export const Snoozing = v.object({ at: v.string(), to: v.string(), messages: v.array(MovedMessage), ids: v.array(v.string()), threadId: v.nullable(v.string()) })
export type Snoozing = v.InferOutput<typeof Snoozing>
const MovedOnce = v.object({ accountId: v.string(), from: v.string(), to: v.string(), messages: v.array(MovedMessage), queued: v.optional(v.string()) })
/**
 * How to undo a move: the messages, now in `from`, go back to `to`. `here` (a snooze job's ID) marks a snooze for the
 * user alone, which moved nothing. `snoozes` are those the move ended by taking mail out of Snoozed, which undoing it
 * puts back. `queued`: the outbox's job for a move that may still be waiting, which undoing it calls off. `copy`: for a
 * move to another account, the copy made there, which undoing it puts in that account's Trash.
 */
export const Moved = v.object({ ...MovedOnce.entries, here: v.optional(v.string()), snoozes: v.optional(v.array(Snoozing)), copy: v.optional(MovedOnce) })
export type Moved = v.InferOutput<typeof Moved>
/** A message by location. */
export const Item = v.object({ accountId: v.string(), folder: v.string(), uid: v.number(), messageId: v.optional(v.nullable(v.string())) })
export type Item = v.InferOutput<typeof Item>
/** How to undo deleting a message's files: the message with them, moved to Trash, and the `copy` that took its place. */
export const Resaved = v.object({ original: Moved, copy: Item })
export type Resaved = v.InferOutput<typeof Resaved>
/** A conversation as the server completes it: its messages, the Message-IDs they have and reply to, and the host's thread ID. */
export const Conversation = v.object({ items: v.array(Item), ids: v.optional(v.array(v.string())), threadId: v.optional(v.nullable(v.string())) })
export type Conversation = v.InferOutput<typeof Conversation>
/** The folder roles messages are moved to. */
export const MoveRole = v.picklist(['archive', 'trash', 'spam', 'inbox'])
export type MoveRole = v.InferOutput<typeof MoveRole>
/** An account's folder by path. */
export const FolderPlace = v.object({ accountId: v.string(), path: v.string() })
export type FolderPlace = v.InferOutput<typeof FolderPlace>
/** Where messages are moved: their account's folder with that role, or an account's folder. */
export const MoveTo = v.union([MoveRole, FolderPlace])
export type MoveTo = v.InferOutput<typeof MoveTo>
/** How to undo moves or copies, and, where they stopped partway, how many messages are `left` where they were and why. */
export const Moves = v.object({ undo: v.array(Moved), left: v.optional(v.object({ messages: v.number(), error: v.string() })) })
export type Moves = v.InferOutput<typeof Moves>
/** What undoing moves restored: each message's folder, its UID before (`was`) and its UID there now, where known. */
export const Restored = v.object({ accountId: v.string(), folder: v.string(), was: v.nullable(v.number()), uid: v.optional(v.nullable(v.number())) })
export type Restored = v.InferOutput<typeof Restored>
/** What deleting a folder removes: the folder, its subfolders and their messages. */
export const FolderSize = v.object({ folders: v.number(), messages: v.number() })
export type FolderSize = v.InferOutput<typeof FolderSize>
/**
 * A view's list or search in it: `account` is a source ID, `role` a folder role or `attachments` for all mail with
 * attachments, `split` an inbox split ID. `label` is an Outlook label, whose mail is in any of the account's folders.
 */
export const View = v.object({ account: v.optional(v.string()), folder: v.optional(v.string()), role: v.optional(v.string()), split: v.optional(v.string()), label: v.optional(v.string()), q: v.optional(v.string()) })
export type View = v.InferOutput<typeof View>
/** An account's failure in a multi-account answer. */
export const Failed = v.object({ accountId: v.string(), email: v.string(), error: v.string() })
export type Failed = v.InferOutput<typeof Failed>
/** How unsubscribing went: one click, by mail, or only on the sender's page at `url`; or there is no way. */
export const Unsubscribed = v.object({ how: v.picklist(['one-click', 'mail', 'page', 'none']), url: v.optional(v.string()) })
export type Unsubscribed = v.InferOutput<typeof Unsubscribed>
export const ListOrder = v.picklist(['newest', 'oldest'])
export type ListOrder = v.InferOutput<typeof ListOrder>
/** Search results by the best match (the words in a title first, then the newest), by time either way, or by the size of their attachments. */
export const SearchOrder = v.picklist(['best', ...ListOrder.options, 'largest'])
export type SearchOrder = v.InferOutput<typeof SearchOrder>
/** A mailing list to mute or unmute in an account, by its List-Id. */
export const MutedList = v.object({ accountId: v.string(), id: v.string(), name: v.optional(v.string()) })
export type MutedList = v.InferOutput<typeof MutedList>
/**
 * A muted conversation, identified by the host's thread ID or the Message-IDs of its messages and the ones they reply
 * to, and its `subject`; or, with `list`, a muted mailing list (its List-Id) and its name as `subject`.
 */
export const Muted = v.object({ id: v.string(), accountId: v.string(), threadId: v.nullable(v.string()), ids: v.array(v.string()), subject: v.string(), list: v.optional(v.string()) })
export type Muted = v.InferOutput<typeof Muted>
/** A conversation that a saved draft replies to: the Message-IDs it replies to, and the host's thread ID if any. */
export const DraftReply = v.object({ threadId: v.nullable(v.string()), ids: v.array(v.string()) })
export type DraftReply = v.InferOutput<typeof DraftReply>
/** Where each account's next page starts: a message number on the server, or a string from the page before, to send back as it came. */
export const Cursor = v.record(v.string(), v.union([v.number(), v.string()]))
export type Cursor = v.InferOutput<typeof Cursor>
/**
 * A page of a list. `left` is how many follow it, where the server can say. `deeper` means the server may find more for
 * a search than the local copy did; `deep` requests it.
 */
export const Page = v.object({ messages: v.array(Summary), cursor: v.nullable(Cursor), errors: v.array(Failed), deeper: v.optional(v.boolean()), left: v.optional(v.number()) })
export type Page = v.InferOutput<typeof Page>

/** Where a mailbox's auto-reply or filters are stored: Gmail, Outlook, the mail server's Sieve, or Dispatch. */
export const Keeper = v.picklist(['google', 'microsoft', 'sieve', 'dispatch'])
export type Keeper = v.InferOutput<typeof Keeper>
export const Audience = v.picklist(['all', 'contacts', 'organisation'])
export type Audience = v.InferOutput<typeof Audience>
/** `text` is Markdown; `start` and `end` are days (YYYY-MM-DD) bounding the period. */
export const AutoReply = v.object({ enabled: v.boolean(), subject: v.string(), text: v.string(), start: v.nullable(v.string()), end: v.nullable(v.string()), audience: Audience })
export type AutoReply = v.InferOutput<typeof AutoReply>
/** What the account's host supports for auto-replies, and the current one; null when it supports none. */
export const AutoReplyState = v.nullable(v.object({ where: Keeper, audiences: v.array(Audience), schedule: v.boolean(), value: AutoReply }))
export type AutoReplyState = v.InferOutput<typeof AutoReplyState>
/**
 * `from` matches a sender's address or name containing the words; `sender` matches exactly that address (as a block saves it).
 * `unless` is words none of which the mail may have. `search` is a whole search, as typed in Dispatch, for hosts that filter by one.
 */
export const FilterWhen = v.object({
  from: v.optional(v.string()),
  sender: v.optional(v.string()),
  to: v.optional(v.string()),
  subject: v.optional(v.string()),
  words: v.optional(v.string()),
  search: v.optional(v.string()),
  unless: v.optional(v.string()),
  attachment: v.optional(v.boolean()),
})
export type FilterWhen = v.InferOutput<typeof FilterWhen>
/** `folder` moves the mail there; `label` adds a Gmail label and leaves it in the inbox; `forward` sends it on to that address and keeps it. */
export const FilterThen = v.object({
  folder: v.optional(v.string()),
  label: v.optional(v.string()),
  archive: v.optional(v.boolean()),
  read: v.optional(v.boolean()),
  star: v.optional(v.boolean()),
  trash: v.optional(v.boolean()),
  forward: v.optional(v.string()),
})
export type FilterThen = v.InferOutput<typeof FilterThen>
export const Filter = v.object({ id: v.string(), when: FilterWhen, then: FilterThen })
export type Filter = v.InferOutput<typeof Filter>
/**
 * The account's filters, what its host lets them do, and filters made elsewhere that can only be shown as text.
 * `forwardsTo` is the addresses Gmail has confirmed for forwarding, the only ones its filters forward to; other hosts forward to any.
 */
export const Filters = v.object({
  where: Keeper,
  when: v.array(v.keyof(FilterWhen)),
  then: v.array(v.keyof(FilterThen)),
  forwardsTo: v.optional(v.array(v.string())),
  rules: v.array(Filter),
  foreign: v.array(v.object({ id: v.string(), description: v.string() })),
})
export type Filters = v.InferOutput<typeof Filters>

/** A label: a Gmail label's path, or an Outlook category's name. `color` is one of FOLDER_COLORS, another color as #rrggbb, or null for none. */
export const Label = v.object({ name: v.string(), color: v.nullable(v.string()) })
export type Label = v.InferOutput<typeof Label>

const Rule = v.pick(Filter, ['when', 'then'])
const InConversation = { accountId: v.string(), folder: v.string(), threadId: v.nullable(v.string()), ids: v.optional(v.array(v.string())) }

export const routes = {
  // Each account's folders, or why they couldn't be fetched; `labels` for an account whose labels are Outlook's categories.
  'GET /api/folders': { answer: v.array(v.union([v.object({ accountId: v.string(), folders: FolderList, labels: v.optional(v.array(Label)) }), Failed])) },
  // An Outlook account's labels. `to` renames one; `color` is one of FOLDER_COLORS, or null for none.
  'POST /api/categories': { body: v.object({ accountId: v.string(), name: v.string(), color: v.optional(v.nullable(v.string())) }), answer: nothing },
  'PATCH /api/categories': { body: v.object({ accountId: v.string(), name: v.string(), to: v.optional(v.string()), color: v.optional(v.nullable(v.string())) }), answer: nothing },
  'DELETE /api/categories': { body: v.object({ accountId: v.string(), name: v.string() }), answer: nothing },
  // `color` is one of FOLDER_COLORS, or null for none.
  'POST /api/folders/color': { body: v.object({ accountId: v.string(), path: v.string(), color: v.optional(v.nullable(v.string())) }), answer: nothing },
  'POST /api/folders': { body: v.object({ accountId: v.string(), name: v.string(), parent: v.optional(v.nullable(v.string())) }), answer: v.object({ path: v.string() }) },
  // Makes the folder mail marked done goes to, in an account that has none.
  'POST /api/folders/done': { body: v.object({ accountId: v.string() }), answer: v.object({ path: v.string() }) },
  // `moved`: the paths of the folder and its subfolders, before and after.
  'POST /api/folders/rename': {
    body: v.object({ accountId: v.string(), path: v.string(), name: v.optional(v.string()), parent: v.optional(v.nullable(v.string())) }),
    answer: v.object({ path: v.string(), moved: v.array(v.object({ from: v.string(), to: v.string() })) }),
  },
  'GET /api/folders/size': { query: v.object({ account: v.string(), path: v.string() }), answer: FolderSize },
  // `deleted`: the deleted paths, deepest first.
  'POST /api/folders/delete': { body: v.object({ accountId: v.string(), path: v.string() }), answer: v.object({ deleted: v.array(v.string()) }) },
  // Trash only; `deleted` is how many messages.
  'POST /api/folders/empty': { body: v.object({ accountId: v.string(), path: v.string() }), answer: v.object({ deleted: v.number() }) },
  'GET /api/autoreply': { query: v.object({ account: v.string() }), answer: AutoReplyState },
  'PUT /api/autoreply': { body: v.object({ ...AutoReply.entries, accountId: v.string() }), answer: AutoReplyState },
  'GET /api/filters': { query: v.object({ account: v.string() }), answer: Filters },
  'POST /api/filters': { body: v.object({ accountId: v.string(), rule: Rule }), answer: Filters },
  'PUT /api/filters/:id': { body: v.object({ accountId: v.string(), rule: Rule }), answer: Filters },
  'DELETE /api/filters/:id': { body: v.object({ account: v.string() }), answer: Filters },
  // `cursor` is a page's Cursor as JSON; `deep: '1'` also asks the servers when the local copy found all it could (Page's `deeper`).
  // With `order` best, a search's first page also holds its best matches from the copy, however old.
  'GET /api/messages': { query: v.object({ ...View.entries, order: v.optional(SearchOrder), deep: v.optional(v.string()), cursor: v.optional(v.string()) }), answer: Page },
  // `more` is set when an account has more than the maximum returned.
  'GET /api/every': { query: View, answer: v.object({ messages: v.array(Summary), more: v.optional(v.boolean()), errors: v.array(Failed) }) },
  'GET /api/message': { query: v.object({ ...MessageAt.entries, whole: v.optional(v.string()) }), answer: Message },
  // For the command line: a message by the `id` /api/shortcuts/find gives it.
  'GET /api/cli/message': { query: v.object({ id: v.string() }), answer: Message },
  // For the command line: the messages by their `ids`, moved to a role's folder or the folder at a path, which each
  // account lacking it gets first.
  'POST /api/cli/move': { body: v.object({ ids: v.array(v.string()), to: v.string() }), answer: v.object({ moved: v.number() }) },
  // Null when the local copy doesn't have it.
  // `place`: the folder it is in, where the account's folder list has it.
  'GET /api/where': { query: v.object({ messageId: v.string(), account: v.optional(v.string()) }), answer: v.nullable(v.object({ ...Summary.entries, place: v.optional(Folder) })) },
  // What a message books, requested again as the calendars change.
  'GET /api/bookings': { query: MessageAt, answer: Booked },
  // Refused when the message asks for no receipt.
  'POST /api/receipt': { body: v.object({ accountId: v.string(), folder: v.string(), uid: v.number(), send: v.boolean(), automatically: v.optional(v.boolean()) }), answer: v.object({ sent: v.boolean() }) },
  // `sizes` by each conversation's `key`, only for those the local copy holds completely.
  'POST /api/sizes': { body: v.object({ conversations: v.array(v.object({ key: v.string(), ...InConversation })) }), answer: v.object({ sizes: v.record(v.string(), v.number()) }) },
  'POST /api/conversation': { body: v.object(InConversation), answer: v.array(Summary) },
  // Its messages in Trash, which `POST /api/conversation` leaves out; none when `folder` is Trash.
  'POST /api/conversation/trashed': { body: v.object(InConversation), answer: v.array(Summary) },
  'POST /api/unsubscribe': { body: Item, answer: Unsubscribed },
  'POST /api/flag': { body: v.object({ items: v.array(Item), flag: v.picklist(['seen', 'starred']), value: v.boolean() }), answer: nothing },
  // Marks everything unread in the folder (the Inbox if omitted) read, for mail and feeds alike; `items` are those marked, for undo.
  'POST /api/read-all': { body: v.object({ accountId: v.string(), folder: v.optional(v.string()) }), answer: v.object({ items: v.array(Item) }) },
  // Fetches anew: a mail account reaches its server again and brings every folder's copy up to date (refused while it
  // can't be reached); feeds fetch those in `folder` (all feeds if omitted).
  'POST /api/refresh': { body: v.object({ accountId: v.string(), folder: v.optional(v.string()) }), answer: nothing },
  // `forGood` lets mail moved to Trash from Trash or Spam be deleted.
  'POST /api/move': { body: v.object({ items: v.array(Item), conversations: v.optional(v.array(Conversation)), to: MoveTo, forGood: v.optional(v.boolean()) }), answer: Moves },
  'POST /api/copy': { body: v.object({ items: v.array(Item), conversations: v.optional(v.array(Conversation)), to: FolderPlace }), answer: Moves },
  // Swaps files of a message for small text files that say so: `files` are their places in its summary's `files`.
  'POST /api/files/delete': { body: v.object({ item: Item, files: v.array(v.number()) }), answer: Resaved },
  'POST /api/files/undelete': { body: Resaved, answer: nothing },
  // Gmail's labels, given as folder paths, or Outlook's categories, by name.
  'POST /api/labels': {
    body: v.object({
      accountId: v.string(),
      conversations: v.array(v.object({ threadId: v.optional(v.nullable(v.string())), ids: v.optional(v.array(v.string())), subject: v.optional(v.string()) })),
      add: v.optional(v.array(v.string())),
      remove: v.optional(v.array(v.string())),
    }),
    answer: nothing,
  },
  // The accounts with folders not in the local copy yet, while those are being downloaded.
  'GET /api/downloading': { answer: v.array(v.string()) },
  'GET /api/muted': { answer: v.array(Muted) },
  'POST /api/mute': { body: v.object({ threads: v.array(v.object({ ...Conversation.entries, subject: v.optional(v.string()) })) }), answer: v.object({ undo: v.array(Moved) }) },
  // Marks `threads` done, and the list's other mail in the inbox.
  'POST /api/mute-list': { body: v.object({ list: MutedList, threads: v.array(Conversation) }), answer: v.object({ undo: v.array(Moved) }) },
  'POST /api/unmute': { body: v.object({ threads: v.array(Conversation) }), answer: nothing },
  'POST /api/unmute-list': { body: v.object({ list: MutedList }), answer: nothing },
} satisfies Contracts
