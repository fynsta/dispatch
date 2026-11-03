import libmime from 'libmime'
import { answers } from '../calendar/answers.ts'
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { settings } from '../settings.ts'
import * as cache from './cache.ts'
import * as calendars from '../calendar/calendars.ts'
import { keepLinks } from '../calendar/links.ts'
import * as feeds from '../feeds/feeds.ts'
import { addressesOf } from '../accounts/identities.ts'
import { actionOf } from './actions.ts'
import { codeOf } from './codes.ts'
import { headerIn, headOf } from './mime.ts'
import { attachedFor, flightsIn, spanned } from '../bookings/flights.ts'
import { inFull, withChanges } from '../bookings/flightChanges.ts'
import { hotelsIn } from '../bookings/hotels.ts'
import { withStayChanges } from '../bookings/stayChanges.ts'
import { GMAIL_ADDS } from '../bookings/bookings.ts'
import { appointmentsIn, restaurantsIn, ticketsIn } from '../bookings/reservations.ts'
import { trainsIn } from '../bookings/trains.ts'
import { passesOf } from '../bookings/passes.ts'
import { eventsIn, occurrenceUid, readInvite, inviteText } from '../calendar/invite.ts'
import { proposalOf } from '../calendar/proposals.ts'
import { organizerZone } from '../calendar/zones.ts'
import { calendarOf } from '../calendar/ical.ts'
import { learnZone } from '../contacts/learnt-zones.ts'
import { meetingOf } from './meetingmail.ts'
import { bounceOf, isOriginal, isReport } from './bounce.ts'
import { isReceiptPart, receiptAsked, receiptOf } from './receipts.ts'
import { publicAddress } from '../link.ts'
import { listOf } from './lists.ts'
import { writtenIn } from './languages.ts'
import { ownOf } from './own.ts'
import { fileName } from './mailfiles.ts'
import * as mail from './mail.ts'
import * as outbox from './outbox.ts'
import { roleSearch } from './foldernames.ts'
import { deceptiveLinks, hintsOf, validatedMark } from '../trust/phishing.ts'
import { listedLinks } from '../trust/reputation.ts'
import { standingWarnings } from '../trust/warnings.ts'
import { isLocked } from '../trust/protect.ts'
import { identities } from '../accounts/identities.ts'
import { serversOnly, tokens } from './query.ts'
import * as reach from '../reach.ts'
import * as sync from './sync.ts'
import * as log from '../log.ts'
import { t } from '../words.ts'

/** The people named in an address header: a group (`Board: anna@x, ben@x;`) expands to its members, and `undisclosed-recipients:;` to nobody. */
const people = (field: Field) => mailboxes(field).flatMap((v) => v.group ?? [v])

const mailboxes = (field: Field) =>
  [field]
    .flat()
    .filter((a) => a !== undefined)
    .flatMap((a) => a.value)

/** The result of a safety check on a message, or `none` if the check itself fails, so a message crafted to break it still opens. */
function checked<T, N>(what: string, check: () => T, none: N): T | N {
  try {
    return check()
  } catch (error) {
    log.warn(`message: could not check ${what}`, { error })
    return none
  }
}

/*
 * Message sources: each mail account (via mail.ts and the local cache in cache.ts) and the feeds (feeds.ts). Routes that
 * list, read, flag and move messages talk to a source whatever its kind; mail-only features (reply, drafts, snooze,
 * mute) stay in mail.ts and the accounts.
 *
 * A source: { id, email (how errors name it), kind, folders(), page(path, at, split, oldest, size),
 * search(path, q, deep, at, most), message(path, uid, { peek, writtenTo }), conversation(path, { threadId, ids }),
 * setFlag(path, uids, 'seen' | 'starred', value), move(path, items, to), restore(move), unread() }.
 */

type MailAccount = import('./imap.ts').MailAccount
type Conversation = import('../api/mail.js').Conversation
type Split = import('./splits.ts').Split
type Parsed = import('./messages.ts').Parsed
type Bounce = Awaited<ReturnType<typeof bounceOf>>
type Rsvp = import('../api/calendar.js').Rsvp
type Answer = import('../calendar/answers.ts').Answer
type ConversationOf = { threadId?: string | null; ids?: string[] }
type Moved = import('../api/mail.js').Moved
type Moving = { uid: number; messageId?: string | null }
type To = import('./outbox.ts').To
type Field = import('mailparser').AddressObject | import('mailparser').AddressObject[] | undefined

export type MessageOptions ={ peek?: boolean; whole?: boolean; writtenTo?: () => Set<string> }

export const FEEDS = feeds.ID

/** Whether feeds are enabled in Settings → Feeds: off until switched on, but on for anyone who followed feeds before the switch existed. */
export const feedsOn = () => settings().feeds ?? feeds.list().length > 0

/** Every source: the mail accounts, then the feeds when they are enabled and at least one is followed. */
export const all = () => [...listAccounts().map(mailSource), ...(feedsOn() && feeds.list().length ? [feedSource] : [])]

/** The source with this ID; throws for an account that no longer exists. */
export const sourceOf = (id: string) => (id === FEEDS ? feedSource : mailSource(getAccount(id)))

/**
 * Where a role is listed for an account: a folder, or a search where there is no folder (Gmail's Done, see roleSearch);
 * on other accounts Starred is the starred mail wherever it is. Null if neither applies.
 */
export async function roleView(account: MailAccount, role: string): Promise<{ path?: string; query?: string } | null> {
  const query = roleSearch(account.kind, role)
  if (query) return { query }
  const path = await mail.folderFor(account, role).catch(() => undefined)
  if (path) return { path }
  if (role === 'starred') return { query: 'is:starred' }
  return null
}

const PAGE = 50
// Readers for each kind of booking besides flights and stays, keyed by the name used in the message's `booked` data.
const READERS = { trains: trainsIn, restaurants: restaurantsIn, tickets: ticketsIn, appointments: appointmentsIn }
/**
 * ISO time until which Gmail may still add this message's booking to the calendar: for mail of a Google account whose
 * calendars contain Gmail-created events, that arrived in the last few minutes and books something with no event yet;
 * null otherwise. Calendars are fetched more often until then so the event shows as soon as Gmail creates it.
 */
export function gmailAddsUntil(account: MailAccount, date: string | Date | undefined, bookings: { event?: unknown }[]) {
  const until = new Date(date ?? NaN).getTime() + GMAIL_ADDS
  if (account.kind !== 'google' || !(until > Date.now()) || !bookings.some((b) => !b.event)) return null
  // If Gmail has created no events, "Events from Gmail" is off in Google Calendar or the mail books nothing Gmail reads.
  if (!calendars.gmailMakesEvents(account.id)) return null
  calendars.hurry(account.id, until)
  return new Date(until).toISOString()
}

/** The kinds of booking a message may contain (see Booked in api/mail.d.ts). */
export const BOOKED = ['flights', 'hotels', ...(Object.keys(READERS) as (keyof typeof READERS)[])] as const

/**
 * Completes conversations ({ items, ids, threadId } each) with messages beyond their `items`, in the folders the items
 * are in: the list loads a conversation a page at a time, while Done, Delete, Move and Mute act on all of it. `only`
 * is a function mapping a conversation to the folders to search instead. Where the server can't say, only the items count.
 */
export async function restOf(threads: Conversation[], only = (t: Conversation) => t.items.map((i) => i.folder)) {
  const found: import('../api/mail.js').Item[] = []
  for (const thread of threads) {
    const known = new Set(thread.items.map((i) => `${i.accountId}\n${i.folder}\n${i.uid}`))
    for (const folder of new Set(only(thread))) {
      const accountId = thread.items[0].accountId
      const messages = await sourceOf(accountId)
        .inFolder(folder, { threadId: thread.threadId, ids: thread.ids ?? [] })
        .catch(() => [])
      for (const m of messages)
        if (!known.has(`${accountId}\n${folder}\n${m.uid}`) && !m.draft)
          found.push({ accountId, folder, uid: m.uid, messageId: m.messageId })
    }
  }
  return found
}

/** Every address the user sends from: the accounts' own addresses plus identities added for sending. */
export const ownAddresses = () => [
  ...listAccounts().map((a: MailAccount) => a.email),
  ...Object.values<{ email: string }[]>(settings().identities ?? {}).flatMap((list) => list.map((i) => i.email)),
]
const FLAGS = { seen: '\\Seen', starred: '\\Flagged' } as const

function mailSource(account: MailAccount) {
  return {
    id: account.id,
    email: account.email,
    kind: 'mail' as const,
    account,
    folders: () => mail.folders(account),
    // A folder whose cache is complete answers from it (and syncs); its cursor is then `cache:` plus the last message
    // loaded. With `split`, the inbox's mail is that of the named splits (splits.ts), which the cache can evaluate; until
    // the inbox is fully cached, a split is its search on the server and the inbox's own list is the whole inbox.
    async page(path: string, at?: string | number | null, split?: Split | null, oldest = false, size = PAGE) {
      if (at == null) sync.soon(account, path)
      if (split && !split.homes.length) return { messages: [], next: null }
      // The cache this cursor belonged to is gone (e.g. the folder was recreated and is syncing again): the list ends here.
      if (String(at ?? '').startsWith('cache:') && !cache.folder(account.id, path)?.complete)
        return { messages: [], next: null, left: 0 }
      if (cache.folder(account.id, path)?.complete && (at == null || String(at).startsWith('cache:')))
        return kept(account, path, at, await onServer(account, split), oldest, size)
      // Listed by the server (e.g. while the cache is first built): queued outbox actions run first, or the user's latest
      // change would appear undone. Offline, the server's list fails as it normally would.
      await outbox.ready(account.id).catch(() => {})
      if (split && !split.homes.includes(-1))
        return {
          messages:
            at == null
              ? await mail.search(account, path, `${split.queries[split.homes[0]]} in:inbox`, split.own, size)
              : [],
          next: null,
        }
      return mail.page(account, path, at, oldest, size)
    },
    search: (path: string, q: string, deep?: boolean, at?: string | null, most?: number) => find(account, path, q, deep, at, most),    // `writtenTo()` returns the people the user has written to, which helps judge mail that may not be from whom it claims.
    async message(path: string, uid: number | string, { peek, writtenTo = () => new Set<string>() }: MessageOptions = {}): Promise<import('../api/mail.js').Message> {
      let parsed: Parsed
      try {
        // A placeholder for a message moved offline has no server UID yet. While the server is down, a message whose raw
        // source is cached opens from it in full, attachments included.
        if (Number(uid) < 0 || (reach.isDown(account.id) && !cache.hasSource(account.id, path, Number(uid))))
          throw Object.assign(new Error(t('{account} can’t be reached.', { account: account.email })), {
            code: 'ENOTFOUND',
          })
        parsed = await mail.message(account, path, uid, { peek })
        if (parsed.offline && !peek && !cache.kept(account.id, path, Number(uid))?.seen)
          outbox.flag(account, path, [Number(uid)], '\\Seen', true).catch(() => {})
      } catch (error) {
        // The cached message, used while the server is unreachable or errors but the cache has the text or HTML.
        const kept = cache.kept(account.id, path, Number(uid))
        const copy = (reach.unreachable(error) || kept?.body || kept?.html) && fromCopy(account, path, uid, peek)
        if (copy) return copy
        throw reach.unreachable(error) ? error : mail.failedWhy(account, error as Error)
      }
      const invitation = inviteOf(account, parsed)
      const called = meetingAsk(parsed, invitation)
      const bounce = await bounceOf(parsed).then((b) => b && { ...b, invitation: invitationOf(b, parsed.date) })
      const hints = checked(
        'who sent it',
        () => hintsOf(parsed, { account, known: writtenTo(), own: listAccounts().map((a: MailAccount) => a.email) }),
        [],
      )
      // These warnings are suppressed when the user trusts the sender (someone they write to): that the provider couldn't
      // confirm the sender, and what a message the user forwarded claims.
      const sender = people(parsed.from)[0]?.address?.toLowerCase()
      const whenTrusted =
        hints.length && sender
          ? checked(
              'who sent it',
              () =>
                hintsOf(parsed, {
                  account,
                  known: new Set([...writtenTo(), sender]),
                  own: listAccounts().map((a: MailAccount) => a.email),
                }),
              [],
            )
          : []
      const deceptive = checked('its links', () => deceptiveLinks(parsed), [])
      const unsafeLinks = checked('its links', () => listedLinks(parsed), [])
      const mark = checked('its brand mark', () => validatedMark(parsed, account), null)
      const standing = standingWarnings({ messageId: parsed.messageId, sender: sender ?? '', hints, whenTrusted, deceptive }, settings())
      const trusted = !standing.hints.length && !standing.deceptive.length && !unsafeLinks.length
      const action = trusted && actionOf(parsed.html || null, people(parsed.from)[0]?.address)
      const passes = trusted ? await passesOf(parsed.attachments) : []
      const flights = trusted
        ? checked(
            'its flights',
            () => {
              const said = { html: parsed.html, text: parsed.text, subject: parsed.subject, sender: people(parsed.from)[0]?.name }
              const mine = { ...said, messageId: parsed.messageId, sent: parsed.date }
              const read = flightsIn({ ...said, date: parsed.date, passes, events: eventsIn(parsed.attachments) }, calendars.flightEvents, (made) => inFull(account.id, mine, made)).map(spanned)
              return withChanges(account.id, { ...mine, address: sender }, read)
            },
            [],
          )
        : []
      const hotels = trusted
        ? checked(
            'its hotels',
            () => {
              const read = hotelsIn({ html: parsed.html, text: parsed.text, subject: parsed.subject, date: parsed.date }, calendars.stayEvents)
              return withStayChanges(account.id, { messageId: parsed.messageId, sent: parsed.date, address: sender }, read)
            },
            [],
          )
        : []
      // A flight's own event shows as that flight.
      const invite = invitation && !attachedFor(invitation, flights) ? invitation : null
      // Trains, tables, tickets and appointments it books, by kind; kinds with none are omitted.
      const booked = trusted
        ? Object.fromEntries(
            Object.entries(READERS).flatMap(([kind, readIn]) => {
              const found = checked(
                `its ${kind}`,
                () =>
                  readIn(
                    { html: parsed.html, text: parsed.text, subject: parsed.subject, date: parsed.date },
                    (from, to, items) => calendars.bookedEvents(kind, from, to, items),
                  ),
                [],
              )
              return found.length ? [[kind, found]] : []
            }),
          )
        : {}
      // Only what it books, not what it cancels: a cancellation neither books an event nor waits for Gmail to create one.
      const holds = Object.fromEntries(Object.entries({ flights, hotels, ...booked }).map(([kind, found]) => [kind, found.filter((b: object) => !('cancelled' in b))]))
      for (const [kind, bookings] of Object.entries(holds))
        checked('its links to its events', () => keepLinks(account.id, parsed.messageId, kind, bookings), null)
      // A cancellation number (such as a PIN) isn't a code to copy.
      const code = trusted && !flights.length && !hotels.length && !Object.keys(booked).length && codeOf({ subject: parsed.subject, text: parsed.text, html: parsed.html || null })
      const gmailAdds = gmailAddsUntil(account, parsed.date, Object.values(holds).flat())
      const receipt = await receiptOf(parsed)
      // Offline, flags are unknown, including whether a receipt was sent.
      const asksReceipt =
        !parsed.offline &&
        receiptAsked(parsed, {
          flags: parsed.flags,
          own: ownAddresses(),
          careful: !trusted,
        })
      const language = checked('its language', () => writtenIn(ownOf(parsed)), undefined)
      const list = listOf((parsed.headerLines ?? []).map((l) => l.line).join('\n'))
      const from: import('../api/mail.js').Person = people(parsed.from)[0] ?? {}
      // Who actually sent it on behalf of the From address, e.g. a shared mailbox member (Sender header).
      const onBehalf = people(parsed.headers.get('sender') as Field)[0]
      const by =
        onBehalf?.address && from.address && onBehalf.address.toLowerCase() !== from.address.toLowerCase()
          ? onBehalf
          : null
      return {
        subject: parsed.subject ?? '',
        from,
        ...(by && { by }),
        replyTo: people(parsed.replyTo),
        to: people(parsed.to),
        cc: people(parsed.cc),
        bcc: people(parsed.bcc),
        date: parsed.date?.toJSON() ?? '',
        messageId: parsed.messageId,
        references: [parsed.references].flat().filter((id): id is string => Boolean(id)),
        // mailparser has already converted cid: images to data: URIs.
        html: parsed.html || null,
        text: parsed.text ?? '',
        ...(language && { language }),
        // mailparser gathers the List-* headers under 'list'.
        unsubscribe: Boolean((parsed.headers.get('list') as { unsubscribe?: unknown } | undefined)?.unsubscribe),
        // The mailing list it came through, with its posting address; see lists.ts.
        ...(list && { list }),
        ...(invite && { invite }),
        // The meeting it invites to or cancels, looked up in Exchange and the calendars; see meetingIn.
        ...(called && { meeting: called }),
        // Bounce details: who it couldn't be delivered to, why, and the original message; see bounce.ts.
        ...(bounce && { bounce }),
        // Reasons it may not be from the claimed sender, judged from its headers and the cache; see phishing.ts.
        ...(hints.length && { hints }),
        ...(whenTrusted.length && { whenTrusted }),
        // Links whose visible text names another site, so the reader can confirm before opening.
        ...(deceptive.length && { deceptive }),
        ...(unsafeLinks.length && { unsafeLinks }),
        ...(mark && { mark }),
        // A received read receipt: who opened which message; see receipts.ts.
        ...(receipt && { receipt }),
        // A read-receipt request not yet sent or refused, and whether to send it without asking.
        ...(asksReceipt && { asksReceipt }),
        // Marks a message built from the cache, which must not replace the server's version (see fromCopy).
        ...(parsed.offline && { offline: true }),
        // The action button page it points to; never shown alongside reasons to distrust the message. See actions.ts.
        ...(action && { action }),
        // The one-time code to copy; never shown with a booking or reasons to distrust the message. See codes.ts.
        ...(code && { code }),
        // Flights it books, with their calendar events; never shown with reasons to distrust the message. See flights.ts.
        ...(flights.length && { flights }),
        // Hotel stays it books, with their calendar events, under the same rule. See hotels.ts.
        ...(hotels.length && { hotels }),
        // Trains, tables, tickets and appointments, under the same rule. See trains.ts and reservations.ts.
        ...booked,
        ...(gmailAdds && { gmailAdds }),
        // S/MIME signature (by whom) and encryption status; see smime.ts.
        ...(parsed.security && { security: parsed.security }),
        // A password-protected file is flagged as such, since its contents haven't been checked.
        attachments: filesOf(parsed, invite, bounce, receipt).map(
          ({ index, filename, contentType, size, content }) => ({
            index,
            filename,
            contentType,
            size,
            ...(isLocked(content, filename) && { locked: true }),
          }),
        ),
      }
    },
    async conversation(path: string, { threadId, ids }: ConversationOf) {
      const folders = cache.isOpen() ? await mail.conversationFolders(account, path) : []
      if (folders.length && folders.every((p) => cache.folder(account.id, p)?.complete))
        return cache.conversation(account.id, folders, { threadId, ids })
      return mail.conversation(account, path, { threadId, ids })
    },
    // The conversation's messages that are in `path` itself, from the cache where it holds the whole folder.
    async inFolder(path: string, { threadId, ids }: ConversationOf) {
      if (cache.isOpen() && cache.folder(account.id, path)?.complete)
        return cache.conversation(account.id, [path], { threadId, ids })
      return mail.inConversation(account, path, { threadId, ids })
    },
    // Changes the server can't receive yet are queued in the outbox and shown as done in the cache.
    setFlag: (path: string, uids: (number | string)[], flag: keyof typeof FLAGS, value: boolean) => outbox.flag(account, path, uids, FLAGS[flag], value),
    move: (path: string, items: Moving[], to: To) => outbox.move(account, path, items, to),
    restore: (move: Moved) => outbox.restore(account, move),
    unread: () => mail.unread(account),
  }
}

const feedSource = {
  id: FEEDS,
  email: 'Feeds',
  kind: 'feeds' as const,
  folders: async () => feeds.folders(),
  // Loading the first page of a feed folder fetches its feeds, like a mail folder syncing; see feeds.soon.
  page: async (path: string, at?: string | number | null, split?: Split | null, oldest?: boolean) => {
    if (at == null) feeds.soon(path).catch(() => {})
    return feeds.page(path, at, oldest)
  },
  search: async (path: string, q: string, deep?: boolean, at?: string | null, most?: number) => ({ messages: feeds.search(path, q, undefined, most), deeper: undefined }),
  message: async (path: string, uid: number | string, { peek, whole }: MessageOptions = {}): Promise<import('../api/mail.js').Message> => feeds.message(uid, { peek, whole }),
  // Each feed item is its own conversation.
  conversation: async () => [],
  inFolder: async () => [],
  setFlag: async (path: string, uids: (number | string)[], flag: string, value: boolean) => feeds.setFlag(uids, flag, value),
  move: async (path: string, items: Moving[], to: To) => feeds.move(path, items, to),
  restore: async (move: Moved) => feeds.restore(move),
  unread: async () => feeds.unread().INBOX,
}

/**
 * A message built from the cache for reading while the server is unreachable: HTML and plain text if recent enough to
 * be stored, otherwise just its first lines, without attachments; inline images come from the cache too, as far as
 * they were stored. Opening it marks it read, as online, once the server answers.
 */
function fromCopy(account: MailAccount, path: string, uid: number | string, peek?: boolean) {
  const m = cache.kept(account.id, path, Number(uid))
  if (!m) return null
  if (!peek && !m.seen) outbox.flag(account, path, [m.uid], '\\Seen', true).catch(() => {})
  const cc = [...(m.cc ?? '').matchAll(/(?:"?([^",<]*?)"?\s*)?<([^<>\s]+@[^<>\s]+)>/g)].map(([, name, address]) => ({
    name: name?.trim() || undefined,
    address,
  }))
  // Link checks still run while the server is unreachable, so the reader still confirms suspicious links.
  const deceptive = checked('its links', () => deceptiveLinks({ html: m.html || false, from: { value: [{ address: m.from.address, name: m.from.name ?? '' }] } } as Parsed), [])
  return {
    subject: m.subject,
    from: m.from,
    replyTo: m.replyTo,
    to: m.to,
    cc,
    date: m.date,
    messageId: m.messageId ?? undefined,
    references: m.parents,
    html: m.html,
    text: m.body ?? m.snippet,
    unsafeLinks: listedLinks({ html: m.html || false, text: m.body ?? m.snippet } as Parsed),
    unsubscribe: false,
    attachments: [],
    ...(deceptive.length && { deceptive }),
    // Must not replace the server's version, which opening the message again fetches once the server is reachable.
    offline: true,
  }
}

/**
 * The inbox's splits (`split` as splits.ts defines it) with each query the cache can't answer (larger:, category:,
 * is:important…) replaced by the Message-IDs of the inbox mail the server finds for it, which the cache can match;
 * left as written those terms would match nothing. Only the newest of them (SPLIT_MOST).
 */
async function onServer(account: MailAccount, split?: Split | null) {
  const labels = account.kind === 'google'
  if (!split?.queries.some((q) => serversOnly(q, { labels }))) return split
  const queries = await Promise.all(
    split.queries.map(async (q) => {
      if (!serversOnly(q, { labels })) return q
      const found = await mail.search(account, 'INBOX', `${q} in:inbox`, split.own, SPLIT_MOST)
      return (
        found
          .flatMap((m) => (m.messageId ? [`rfc822msgid:${m.messageId.replace(/^<|>$/g, '')}`] : []))
          .join(' OR ') || 'rfc822msgid:none@dispatch.invalid'
      )
    }),
  )
  return { ...split, queries }
}
const SPLIT_MOST = 500

/** A page of a cached folder, newest first (or `oldest` first), starting after the cursor `at` ("cache:date uid"), with the cursor for the next page and how many messages follow. */
function kept(account: MailAccount, path: string, at: string | number | null | undefined, split: Split | null | undefined, oldest: boolean, size = PAGE) {
  const key = at ? String(at).slice('cache:'.length) : null
  const after = key
    ? { date: key.slice(0, key.lastIndexOf(' ')), uid: Number(key.slice(key.lastIndexOf(' ') + 1)) }
    : null
  const { messages, left } = cache.pageAfter(account.id, path, after, size, split, oldest)
  const last = messages.at(-1)
  return { messages, next: left && last ? `cache:${last.woke ?? last.date} ${last.uid}` : null, left }
}

/**
 * Searches an account's mail: in the cache once its inbox is complete there (all folders except Spam and Trash unless
 * `in:` says otherwise), otherwise on the server, also for operators the cache can't answer such as larger:. The cache
 * stores plain text of recent mail only, so a word search can go `deeper`: with `deep` the server is asked too and can
 * find words in older mail. Paged from `at`, the previous page's cursor (`cache:` plus the last message shown, or the
 * server's, see `mail.searchPage`); at most `most` per page if given.
 */
async function find(account: MailAccount, path: string, q: string, deep?: boolean, at?: string | null, most?: number): Promise<{ messages: import('../api/mail.js').Summary[]; next: string | null; left: number; deeper?: boolean }> {
  // `me` (from:me) means any of the account's addresses.
  const own = tokens(q).some((t) => t.key && t.value.toLowerCase() === 'me')
    ? (await identities(account)).map((i) => i.email)
    : []
  // As for a folder's list: a cursor from a cache that is gone ends the search.
  if (String(at ?? '').startsWith('cache:') && !cache.folder(account.id, 'INBOX')?.complete)
    return { messages: [], next: null, left: 0 }
  const server = () => mail.searchPage(account, path, q, at, own, most)
  if (
    !cache.folder(account.id, 'INBOX')?.complete ||
    serversOnly(q, { labels: account.kind === 'google' }) ||
    (!deep && String(at ?? '').startsWith('imap:'))
  )
    return server()
  const places = await mail.searchFolders(account, path, q, { wide: true })
  const known = places.filter((p) => cache.folder(account.id, p.path))
  // A folder the cache doesn't hold (e.g. a Gmail label) is searched entirely on the server.
  const everywhere = known.length < places.length
  if (deep) return mail.searchPage(account, path, everywhere ? q : `${q} before:${sync.textSince()}`, at, own, most)
  const after = at ? JSON.parse(String(at).slice('cache:'.length)) : null
  const { messages, left } = cache.searchPage(account.id, known, q, { after, own, most })
  const last = messages.at(-1)
  return {
    messages,
    next: left && last
      ? `cache:${JSON.stringify({ date: last.date, uid: last.uid, folder: last.folder, id: last.messageId })}`
      : null,
    left,
    ...(!at && { deeper: everywhere || tokens(q).some((t) => !t.key) }),
  }
}

/** Stores the time zone an invitation's organizer used, to learn where they are (zones.ts), unless the organizer is `mine`. */
function learnOrganizer(ics: string, mine: string[]) {
  const { events = [], zones = [] } = calendarOf(ics) ?? {}
  const found = events[0] && organizerZone(events[0], zones)
  if (found && !mine.includes(found.address)) learnZone(found.address, 'meetings', found.zone, found.at)
}

const ANSWERED = ['accepted', 'tentative', 'declined']
const isAnswer = (a: unknown): a is Rsvp => ANSWERED.includes(a as string)

/**
 * The invitation in a parsed message with the user's answer: from the account's calendar, which may ask again (Exchange
 * does when a meeting moved) unless they answered here since and the calendar hasn't caught up; else the answer given
 * here, else the invitation's own. Its `uid` is the one the account's calendars use.
 */
export function inviteOf(account: MailAccount, parsed: Pick<Parsed, 'attachments' | 'from'>): import('../api/calendar.js').Invite | null {
  const ics = inviteText(parsed.attachments)
  const read = ics && readInvite(ics)
  if (!read) return null
  learnOrganizer(ics, addressesOf(account))
  const occurrence = occurrenceUid(ics)
  const invite = occurrence && calendars.answerOf(account.id, occurrence) ? { ...read, uid: occurrence } : read
  const saved = answers()[`${account.id} ${invite.uid}`]
  const here: Exclude<Answer, string> | undefined = saved === 'kept' ? undefined : typeof saved === 'string' ? { answer: saved } : saved
  const calendar = calendars.answerOf(account.id, invite.uid)
  const mine = addressesOf(account)
  const own = invite.attendees.find((a) => a.address && mine.includes(a.address))?.status
  // An answer sent by mail before the calendar had the event stands while the calendar has none.
  const behind = here?.answer && (calendar === here.calendar || (!here.calendar && !isAnswer(calendar)))
  const said = behind ? here.answer : calendar ?? here?.answer ?? own
  const answer = isAnswer(said) ? said : null
  const answered = { ...invite, answer }
  if (invite.method === 'COUNTER') return { ...answered, ...proposalOf(account.id, answered, parsed.from?.value?.[0]?.address?.toLowerCase()) }
  return { ...answered, ...(here?.proposed && { proposed: here.proposed }) }
}

// Outlook's link to the meeting a mail concerns, which it sends instead of an invitation between its own accounts.
const OUTLOOK_MEETING = /https:\/\/outlook\.(office365|office|live)\.com\/owa\/\S*path=\/calendar\/item/i

/**
 * What to look up about the meeting a mail concerns, in the form `meetingIn` takes: a cancelling invitation names its
 * event; an Outlook mail inviting to or cancelling a meeting without an invitation (Outlook sends a link instead
 * between its own accounts) is looked up in Exchange by `messageId` and names the meeting by its title (from the
 * subject or Thread-Topic) and its organizer, the sender. Null for other mail. It is looked up separately from the
 * message because the calendar may learn of the meeting only after the mail arrives.
 */
export function meetingAsk(parsed: Pick<Parsed, 'text' | 'from' | 'subject' | 'headers' | 'messageId'>, invite: import('../api/calendar.js').Invite | null) {
  if (invite) return invite.cancelled ? { uid: invite.uid, start: invite.start } : null
  if (!OUTLOOK_MEETING.test(parsed.text ?? '')) return null
  const from = mailboxes(parsed.from)[0]
  if (!from?.address) return null
  return {
    subject: parsed.subject ?? '',
    topic: String(parsed.headers.get('thread-topic') ?? '').trim(),
    organizer: from.address,
    name: from.name ?? '',
    ...(parsed.messageId && { messageId: parsed.messageId }),
  }
}

/**
 * The meeting a mail concerns, as an invitation: a cancellation, with `event` (its occurrence in the account's
 * calendar, while the calendar still holds it as cancelled; see `cancelledIn`) to be removed there; or, for Outlook mail
 * inviting to a meeting, the event Exchange links to the message (see `invitedIn`), answered there. Null if it concerns
 * no meeting. For a Microsoft account, Exchange says whether the mail invites or cancels and when (stored with the
 * message even if the meeting is gone, see meetingmail.ts), and the calendar is asked only for the occurrence; where
 * Exchange can't say, a Microsoft message with an ID is not matched by guesswork.
 */
export async function meetingIn(account: MailAccount, { uid, start, subject, topic, organizer, name, messageId }: import('../api/mail.js').Message['meeting'] = {}): Promise<import('../api/calendar.js').Invite | null> {
  if (uid) return fromCalendar(calendars.cancelledIn(account.id, { uid, start }), topic)
  const meeting = account.kind === 'microsoft' && messageId ? await meetingOf(account, messageId) : null
  if (!meeting) return account.kind === 'microsoft' && messageId ? null : fromCalendar(calendars.cancelledIn(account.id, { titles: [subject, topic].filter((t) => t !== undefined), organizer }), topic)
  if (meeting.type === 'meetingRequest') return invited(calendars.invitedIn(account.id, meeting.eventId, meeting.start), meeting.alone)
  if (meeting.type !== 'meetingCancelled' || !meeting.start) return null
  const found = calendars.cancelledIn(account.id, {
    titles: [subject, topic, meeting.subject].filter((t) => t !== undefined),
    organizer,
    start: meeting.start,
  })
  return {
    method: 'CANCEL',
    uid: found?.uid ?? '',
    summary: topic || meeting.subject || subject || '',
    location: meeting.location ?? '',
    description: '',
    start: meeting.start,
    end: meeting.end ?? null,
    allDay: meeting.allDay ?? false,
    repeats: false,
    cancelled: true,
    organizer: { name, address: organizer },
    attendees: [],
    files: [],
    answer: null,
    ...(found && { event: found.id }),
  }
}

/** The meeting a mail is about, found in the calendar by `meetingIn`, or else the invitation it carries. */
export async function meetingOfMail(account: MailAccount, parsed: Parsed) {
  const invite = inviteOf(account, parsed)
  const ask = meetingAsk(parsed, invite)
  return ask ? meetingIn(account, ask) : invite
}

/**
 * Searches each of `accounts` in turn and returns the first of the newest few results for which `read` returns
 * something, as { account, m, found }; null if none does.
 */
export async function firstFound<T>(accounts: MailAccount[], query: string, read: (account: MailAccount, m: Awaited<ReturnType<typeof mail.search>>[number]) => Promise<T | null | undefined | false>) {
  for (const account of accounts) {
    for (const m of await mail.search(account, 'INBOX', query, addressesOf(account), 5).catch(() => [])) {
      const found = await read(account, m)
      if (found) return { account, m, found }
    }
  }
  return null
}

/**
 * The inbox mail that cancels event `id`: among the newest from its organizer naming it, in the account whose calendar
 * holds it. Only works while the calendar still holds the cancelled event.
 */
export async function callingOff(id: string): Promise<import('../api/mail.js').Item | null> {
  const event = calendars.event(id)
  const organizer = event?.cancelled && event.organizer?.address
  const account = organizer && listAccounts().find((a: MailAccount) => a.id === calendars.accountIdOf(event.calendar))
  if (!account) return null
  const found = await firstFound([account], `in:inbox from:${organizer} "${event.summary.replace(/"/g, '')}"`, async (account, m) => {
    const parsed = await mail.message(account, m.folder, m.uid, { peek: true }).catch(() => null)
    return parsed && (await meetingOfMail(account, parsed))?.event === id
  })
  return found && { accountId: found.account.id, folder: found.m.folder, uid: found.m.uid, messageId: found.m.messageId ?? null }
}

/**
 * A meeting the account is invited to, as an invitation with `event`, its occurrence in the account's calendar. With
 * `alone`, the invitation is about one occurrence of a series, given as `occurrence`.
 */
function invited(found: ReturnType<typeof calendars.invitedIn>, alone = false) {
  const read = found && calendars.event(found.id)
  if (!read) return null
  return {
    method: 'REQUEST',
    uid: found.uid,
    summary: found.summary,
    location: found.location,
    description: read.description ?? '',
    start: found.start,
    end: found.end,
    allDay: found.allDay,
    repeats: found.repeats,
    cancelled: false,
    organizer: read.organizer,
    attendees: read.attendees,
    files: read.files,
    answer: isAnswer(found.answer) ? found.answer : null,
    event: found.id,
    ...(alone && found.repeats && { occurrence: found.start }),
  }
}

/** A meeting cancelled in the calendar, as a cancelling invitation with `event`, its occurrence there. */
function fromCalendar(found: ReturnType<typeof calendars.cancelledIn>, topic?: string) {
  const read = found && calendars.event(found.id)
  if (!read) return null
  return {
    method: 'CANCEL',
    uid: found.uid,
    // Outlook prefixes the subject with a "cancelled" word, while the calendar keeps the bare title; the mail's topic is the bare title.
    summary: topic && found.summary.endsWith(topic) ? topic : found.summary,
    location: found.location,
    description: read.description ?? '',
    start: found.start,
    end: found.end,
    allDay: found.allDay,
    repeats: found.repeats,
    cancelled: true,
    organizer: read.organizer,
    attendees: read.attendees,
    files: read.files,
    answer: null,
    event: found.id,
  }
}

/**
 * For a bounce, the calendar event whose invitation bounced: { id, calendar, uid, summary, start, end, allDay, booking }.
 * `booking` is the token of a booking made through the user's own booking link (its cancel link, in the event's notes,
 * on their server), or null. Null overall if the bounced mail wasn't an invitation or the event is gone.
 */
export function invitationOf(bounce: { recipients: { address: string }[]; original?: { uid?: string | null } | null }, at?: string | Date | null) {
  for (const { address } of bounce.recipients) {
    const found = calendars.invitationTo(address, { uid: bounce.original?.uid, at: at ? new Date(at).getTime() : Date.now() })
    if (!found) continue
    const { description, ...event } = found
    const server = publicAddress()?.replace(/\/+$/, '')
    const cancel = String(description ?? '').match(/(https?:\/\/\S+?)\/book\/cancel\/([a-z0-9]+)/)
    return { ...event, booking: server && cancel && cancel[1] === server ? cancel[2] : null }
  }
  return null
}

/**
 * The attachments a message lists, each by its position among the parts. Inline images shown by the HTML belong to the
 * HTML, and an invitation's unnamed calendar part shows as the invitation; an attached .ics stays a file. A delivery
 * report's own part shows as the bounce, and the returned message is a file named after its subject; a read receipt's
 * parts show as the receipt. An unnamed alternative body version besides text and HTML (such as Gmail's AMP) isn't one.
 */
export function filesOf(parsed: Pick<Parsed, 'attachments'>, invite: unknown, bounce: Bounce, receipt: unknown) {
  return parsed.attachments
    .map((a, index) => ({ ...a, index }))
    .filter(
      (a) =>
        !a.related &&
        !(a.alternative && !a.filename) &&
        !(invite && !a.filename && /^text\/calendar$/i.test(a.contentType)) &&
        !isReport(a) &&
        !(receipt && isReceiptPart(a)),
    )
    .map((a) => ({
      ...a,
      filename:
        a.filename ??
        (bounce && isOriginal(a)
          ? fileName(bounce.original?.subject, /headers$/i.test(a.contentType) ? 'txt' : 'eml')
          : attachmentName(a, a.index)),
    }))
}

/** A name for an attachment that has none: an attached message uses its subject (as an .eml file); others use their part position. */
export function attachmentName(a: Pick<import('mailparser').Attachment, 'filename' | 'contentType' | 'content'>, index: number) {
  if (a.filename) return a.filename
  if (/^message\/rfc822$/i.test(a.contentType) && a.content) {
    const subject = headerIn(headOf(a.content.toString('utf8')), 'subject')
    return fileName(subject && libmime.decodeWords(subject), 'eml')
  }
  return `attachment-${index + 1}`
}

/** The attachments of a parsed message as the reader lists them, for Save all: `filesOf` with the invitation, bounce and receipt parts it finds. */
export async function listedFiles(account: MailAccount, parsed: Parsed) {
  return filesOf(parsed, inviteOf(account, parsed), await bounceOf(parsed), await receiptOf(parsed))
}
