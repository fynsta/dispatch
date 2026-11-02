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
import { flightsIn, spanned } from '../bookings/flights.ts'
import { withChanges } from '../bookings/flightChanges.ts'
import { hotelsIn } from '../bookings/hotels.ts'
import { withStayChanges } from '../bookings/stayChanges.ts'
import { GMAIL_ADDS } from '../bookings/bookings.ts'
import { appointmentsIn, restaurantsIn, ticketsIn } from '../bookings/reservations.ts'
import { trainsIn } from '../bookings/trains.ts'
import { passesOf } from '../bookings/passes.ts'
import { occurrenceUid, readInvite, inviteText } from '../calendar/invite.ts'
import { proposalOf } from '../calendar/proposals.ts'
import { organizerZone } from '../calendar/zones.ts'
import { calendarOf } from '../calendar/ical.ts'
import { learnZone } from '../contacts/learnt-zones.ts'
import { meetingOf } from './meetingmail.ts'
import { bounceOf, isOriginal, isReport } from './bounce.ts'
import { isReceiptPart, receiptAsked, receiptOf } from './receipts.ts'
import { publicAddress } from '../link.ts'
import { listOf } from './lists.ts'
import { fileName } from './mailfiles.ts'
import * as mail from './mail.ts'
import * as outbox from './outbox.ts'
import { roleSearch } from './foldernames.ts'
import { deceptiveLinks, hintsOf, validatedMark } from '../trust/phishing.ts'
import { listedLinks } from '../trust/reputation.ts'
import { isLocked } from '../trust/protect.ts'
import { identities } from '../accounts/identities.ts'
import { serversOnly, tokens } from './query.ts'
import * as reach from '../reach.ts'
import * as sync from './sync.ts'
import * as log from '../log.ts'
import { t } from '../words.ts'

/** The people an address header names: a group, as `Board: anna@x, ben@x;`, is its members, and `undisclosed-recipients:;` nobody. */
const people = (field: Field) => mailboxes(field).flatMap((v) => v.group ?? [v])

const mailboxes = (field: Field) =>
  [field]
    .flat()
    .filter((a) => a !== undefined)
    .flatMap((a) => a.value)

/** What a check of a message's safety finds, or `none` when the check itself fails: a message built to break it still opens. */
function checked<T, N>(what: string, check: () => T, none: N): T | N {
  try {
    return check()
  } catch (error) {
    log.warn(`message: could not check ${what}`, { error })
    return none
  }
}

/*
 * Where messages come from: each mail account, through mail.ts and the copy of its mail in cache.js, and the feeds,
 * through feeds.ts. The routes that list, read, flag and move messages ask a source, whichever kind it is; what only
 * mail has, such as replying, drafts, snoozing and muting, stays with mail.ts and the accounts.
 *
 * A source: { id, email (what errors name it by), kind, folders(), page(path, at, split, oldest, size), search(path, q, deep, at, most), message(path, uid, { peek, writtenTo }),
 * conversation(path, { threadId, ids }), setFlag(path, uids, 'seen' | 'starred', value), move(path, items, to), restore(move), unread() }.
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

/**
 * Whether feeds are on, in Settings → Feeds: off until turned on there, but on for whoever followed feeds before there was
 * the switch, so that theirs do not vanish.
 */
export const feedsOn = () => settings().feeds ?? feeds.list().length > 0

/** Every source: the mail accounts, then the feeds once they are on and one is followed. */
export const all = () => [...listAccounts().map(mailSource), ...(feedsOn() && feeds.list().length ? [feedSource] : [])]

/** The source with this ID; an account that no longer exists throws. */
export const sourceOf = (id: string) => (id === FEEDS ? feedSource : mailSource(getAccount(id)))

/**
 * Where an account's folder with `role` is listed: a folder, or a search where it has none (Gmail's Done, roleSearch), and
 * Starred elsewhere is the starred mail wherever it is; null where it has neither.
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
// What reads each kind of booking from a message, besides flights and stays, by the name the message gives them.
const READERS = { trains: trainsIn, restaurants: restaurantsIn, tickets: ticketsIn, appointments: appointmentsIn }
/**
 * Until when Gmail may still put what a message books in the calendar, as an ISO time: for the mail of a Google account
 * whose calendars have events Gmail made, that came in the last few minutes and books something without its event yet;
 * null otherwise. Its calendars are fetched more often until then, so that the event shows as soon as Gmail has made it.
 */
export function gmailAddsUntil(account: MailAccount, date: string | Date | undefined, bookings: { event?: unknown }[]) {
  const until = new Date(date ?? NaN).getTime() + GMAIL_ADDS
  if (account.kind !== 'google' || !(until > Date.now()) || !bookings.some((b) => !b.event)) return null
  // Where Gmail has made no event, "Events from Gmail" is off in Google Calendar, or the mail books nothing it reads.
  if (!calendars.gmailMakesEvents(account.id)) return null
  calendars.hurry(account.id, until)
  return new Date(until).toISOString()
}

/** The kinds of booking a message may give, by the name it gives them (Booked in api/mail.d.ts). */
export const BOOKED = ['flights', 'hotels', ...(Object.keys(READERS) as (keyof typeof READERS)[])] as const

/**
 * The messages of conversations ({ items, ids, threadId } each) beyond those their `items` name, in the folders the items
 * are in: the list loads a conversation's messages a page at a time, and Done, Delete, Move and Mute take all of it. With
 * `only`, a function of a conversation giving the folders to look in, any others. Where the server can't say, it is the items alone.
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

/** Every address the user's mail is from: the accounts' own, and those typed in to send from. */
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
    // A folder whose copy is complete answers from it, and syncs; its cursor is then `cache:` and the last message loaded.
    // With `split`, the inbox's mail is that of the splits it names (splits.js), which the copy knows; until the inbox is
    // all there, a split is its search on the server, and the inbox's own list all of the inbox.
    async page(path: string, at?: string | number | null, split?: Split | null, oldest = false, size = PAGE) {
      if (at == null) sync.soon(account, path)
      if (split && !split.homes.length) return { messages: [], next: null }
      // The copy this cursor belongs to is gone, as when the folder was made anew and is synced again: the list ends here.
      if (String(at ?? '').startsWith('cache:') && !cache.folder(account.id, path)?.complete)
        return { messages: [], next: null, left: 0 }
      if (cache.folder(account.id, path)?.complete && (at == null || String(at).startsWith('cache:')))
        return kept(account, path, at, await onServer(account, split), oldest, size)
      // Listed by the server, as while the copy is first made, what waits in the outbox is done there first, or what the
      // user just did would show undone. Offline, the server's list fails as it would.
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
    search: (path: string, q: string, deep?: boolean, at?: string | null, most?: number) => find(account, path, q, deep, at, most),    // `writtenTo()` gives whom the user has written to, which tells mail that may not be from whom it says.
    async message(path: string, uid: number | string, { peek, writtenTo = () => new Set<string>() }: MessageOptions = {}): Promise<import('../api/mail.js').Message> {
      let parsed: Parsed
      try {
        // A stand-in for a message moved offline has no UID on the server yet. While the server is down, a message the copy
        // keeps as it came opens from it in full, attachments and all.
        if (Number(uid) < 0 || (reach.isDown(account.id) && !cache.hasSource(account.id, path, Number(uid))))
          throw Object.assign(new Error(t('{account} can’t be reached.', { account: account.email })), {
            code: 'ENOTFOUND',
          })
        parsed = await mail.message(account, path, uid, { peek })
        if (parsed.offline && !peek && !cache.kept(account.id, path, Number(uid))?.seen)
          outbox.flag(account, path, [Number(uid)], '\\Seen', true).catch(() => {})
      } catch (error) {
        // The copy, while the server can't be reached, or answers with an error but the copy has the message's text or HTML.
        const kept = cache.kept(account.id, path, Number(uid))
        const copy = (reach.unreachable(error) || kept?.body || kept?.html) && fromCopy(account, path, uid, peek)
        if (copy) return copy
        throw reach.unreachable(error) ? error : mail.failedWhy(account, error as Error)
      }
      const invite = inviteOf(account, parsed)
      const called = meetingAsk(parsed, invite)
      const bounce = await bounceOf(parsed).then((b) => b && { ...b, invitation: invitationOf(b, parsed.date) })
      const hints = checked(
        'who sent it',
        () => hintsOf(parsed, { account, known: writtenTo(), own: listAccounts().map((a: MailAccount) => a.email) }),
        [],
      )
      // What holds still where the user trusts its sender, as one they write to: that their provider couldn't confirm it
      // came from them, and what a message they forwarded claims.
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
      const action =
        !hints.length &&
        !deceptive.length &&
        !unsafeLinks.length &&
        actionOf(parsed.html || null, people(parsed.from)[0]?.address)
      const trusted = !hints.length && !deceptive.length && !unsafeLinks.length
      const passes = trusted ? await passesOf(parsed.attachments) : []
      const flights = trusted
        ? checked(
            'its flights',
            () => {
              const said = { html: parsed.html, text: parsed.text, subject: parsed.subject }
              const read = flightsIn({ ...said, date: parsed.date, passes }, calendars.flightEvents).map(spanned)
              return withChanges(account.id, { ...said, messageId: parsed.messageId, sent: parsed.date, address: sender }, read)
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
      // What it books, without what it cancels, which neither books an event nor waits for Gmail to.
      const holds = { flights, hotels: hotels.filter((h) => !h.cancelled) }
      // The trains, tables, tickets and appointments it books, by kind, those it books none of left out.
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
      for (const [kind, bookings] of Object.entries({ ...holds, ...booked }))
        checked('its links to its events', () => keepLinks(account.id, parsed.messageId, kind, bookings), null)
      // A cancellation's number, as its PIN, is no code to copy.
      const code = trusted && !flights.length && !hotels.length && !Object.keys(booked).length && codeOf({ subject: parsed.subject, text: parsed.text, html: parsed.html || null })
      const gmailAdds = gmailAddsUntil(account, parsed.date, [...holds.flights, ...holds.hotels, ...Object.values(booked).flat()])
      const receipt = await receiptOf(parsed)
      // Offline, its flags aren't known, which say whether a receipt was sent.
      const asksReceipt =
        !parsed.offline &&
        receiptAsked(parsed, {
          flags: parsed.flags,
          own: ownAddresses(),
          careful: hints.length > 0 || deceptive.length > 0 || unsafeLinks.length > 0,
        })
      const list = listOf((parsed.headerLines ?? []).map((l) => l.line).join('\n'))
      const from: import('../api/mail.js').Person = people(parsed.from)[0] ?? {}
      // Whoever sent it for the address it is from, as a member of a shared mailbox does on its behalf (Sender:).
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
        // mailparser has already turned cid: images into data: URIs.
        html: parsed.html || null,
        text: parsed.text ?? '',
        // mailparser gathers the List-* headers under 'list'.
        unsubscribe: Boolean((parsed.headers.get('list') as { unsubscribe?: unknown } | undefined)?.unsubscribe),
        // The list it came through, with the address that writes to it; see lists.js.
        ...(list && { list }),
        ...(invite && { invite }),
        // A meeting it invites to or says was called off, to ask Exchange and the calendars for: see meetingIn.
        ...(called && { meeting: called }),
        // Mail that came back: to whom it couldn't go, why, and the message it was; see bounce.ts.
        ...(bounce && { bounce }),
        // Why it may not be from whom it says, from its headers and the copy of mail on this Mac; see phishing.js.
        ...(hints.length && { hints }),
        ...(whenTrusted.length && { whenTrusted }),
        // Its links whose text is an address on another site, for the reader to ask before opening.
        ...(deceptive.length && { deceptive }),
        ...(unsafeLinks.length && { unsafeLinks }),
        ...(mark && { mark }),
        // A read receipt that came back: who opened which message; see receipts.js.
        ...(receipt && { receipt }),
        // Where it asks for a read receipt, one not yet sent or refused, and whether to send it without asking.
        ...(asksReceipt && { asksReceipt }),
        // As the copy keeps it, not to be kept in place of the message as the server has it, as for fromCopy.
        ...(parsed.offline && { offline: true }),
        // The page it points to, as Gmail's buttons do; never beside reasons to distrust it. See actions.js.
        ...(action && { action }),
        // The one-time code it brings, to copy; never beside a booking or reasons to distrust it. See codes.ts.
        ...(code && { code }),
        // The flights it books, with their events in the calendars; never beside reasons to distrust it. See flights.js.
        ...(flights.length && { flights }),
        // The hotel stays it books, with their events in the calendars, likewise. See hotels.js.
        ...(hotels.length && { hotels }),
        // Its trains, tables, tickets and appointments, likewise. See trains.js and reservations.js.
        ...booked,
        ...(gmailAdds && { gmailAdds }),
        // Whether it was signed, by whom, and encrypted, with S/MIME; see smime.js.
        ...(parsed.security && { security: parsed.security }),
        // A password-protected file says so, as nothing has checked what is in it.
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
    // The messages of a conversation that are in `path` itself, from the copy where it has the whole folder.
    async inFolder(path: string, { threadId, ids }: ConversationOf) {
      if (cache.isOpen() && cache.folder(account.id, path)?.complete)
        return cache.conversation(account.id, [path], { threadId, ids })
      return mail.inConversation(account, path, { threadId, ids })
    },
    // What the server cannot be told now waits in the outbox, and shows done in the copy.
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
  // The first page of a folder fetches its feeds, as a mail folder syncs; see feeds.soon.
  page: async (path: string, at?: string | number | null, split?: Split | null, oldest?: boolean) => {
    if (at == null) feeds.soon(path).catch(() => {})
    return feeds.page(path, at, oldest)
  },
  search: async (path: string, q: string, deep?: boolean, at?: string | null, most?: number) => ({ messages: feeds.search(path, q, undefined, most), deeper: undefined }),
  message: async (path: string, uid: number | string, { peek, whole }: MessageOptions = {}): Promise<import('../api/mail.js').Message> => feeds.message(uid, { peek, whole }),
  // An item is a conversation of its own.
  conversation: async () => [],
  inFolder: async () => [],
  setFlag: async (path: string, uids: (number | string)[], flag: string, value: boolean) => feeds.setFlag(uids, flag, value),
  move: async (path: string, items: Moving[], to: To) => feeds.move(path, items, to),
  restore: async (move: Moved) => feeds.restore(move),
  unread: async () => feeds.unread().INBOX,
}

/**
 * A message as the copy has it, for reading while its server cannot be reached: its HTML and plain text, if it is recent
 * enough to be kept, else its first lines, without attachments; the images its HTML shows from the message's own parts come from the copy too, as far as it kept them. Opening it marks it read,
 * as online, once the server answers.
 */
function fromCopy(account: MailAccount, path: string, uid: number | string, peek?: boolean) {
  const m = cache.kept(account.id, path, Number(uid))
  if (!m) return null
  if (!peek && !m.seen) outbox.flag(account, path, [m.uid], '\\Seen', true).catch(() => {})
  const cc = [...(m.cc ?? '').matchAll(/(?:"?([^",<]*?)"?\s*)?<([^<>\s]+@[^<>\s]+)>/g)].map(([, name, address]) => ({
    name: name?.trim() || undefined,
    address,
  }))
  // Its links still go where they go while its server can't be reached, so the reader still asks before opening them.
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
    // Not to be kept in place of the message as the server has it, which opening it again fetches once it can.
    offline: true,
  }
}

/**
 * The splits of an inbox, `split` as splits.js has them, with each query the copy can't answer (larger:, category:,
 * is:important…) as the Message-IDs of the mail the server finds for it in the inbox, which the copy does: left as
 * they were, those words would find nothing in it. The newest of it only (SPLIT_MOST).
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

/**
 * A page of a folder's copy, from the newest (or `oldest`) on or after the cursor `at`, "cache:date uid", the cursor of
 * the next, and how many come after it.
 */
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
 * Searches an account's mail: in the copy, once its inbox is complete there, in every folder but Spam and Trash unless
 * `in:` says otherwise; else on the server, as for an operator the copy can't answer, such as larger:. The copy keeps the
 * plain text of recent mail only, so a search for words is `deeper`: the server can find them in older mail, which with
 * `deep` it is asked for. A page at a time, from `at`, the cursor of the page before: `cache:` and the last message shown,
 * or the server's (`mail.searchPage`). At most `most` to a page, if given.
 */
async function find(account: MailAccount, path: string, q: string, deep?: boolean, at?: string | null, most?: number): Promise<{ messages: import('../api/mail.js').Summary[]; next: string | null; left: number; deeper?: boolean }> {
  // `me`, as in from:me, is any of the account's addresses.
  const own = tokens(q).some((t) => t.key && t.value.toLowerCase() === 'me')
    ? (await identities(account)).map((i) => i.email)
    : []
  // As for a folder's list: a cursor of a copy that is gone ends the search.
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
  // A folder the copy does not keep, such as a Gmail label, is the server's to search, all of it.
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

/** Keeps the zone an invitation's organizer gave its time in, for where they are (zones.js), unless they are `mine`. */
function learnOrganizer(ics: string, mine: string[]) {
  const { events = [], zones = [] } = calendarOf(ics) ?? {}
  const found = events[0] && organizerZone(events[0], zones)
  if (found && !mine.includes(found.address)) learnZone(found.address, 'meetings', found.zone, found.at)
}

const ANSWERED = ['accepted', 'tentative', 'declined']
const isAnswer = (a: unknown): a is Rsvp => ANSWERED.includes(a as string)

/**
 * The invitation in a parsed message, with how the user answered it: as the account's calendar says, which may ask again
 * (Exchange does for a meeting moved), unless they answered here since and it has not caught up; else here, else as the
 * invitation says. Its `uid` is the one the account's calendars know it by.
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
  // One answered by mail before the calendar had it stands while the calendar has no answer.
  const behind = here?.answer && (calendar === here.calendar || (!here.calendar && !isAnswer(calendar)))
  const said = behind ? here.answer : calendar ?? here?.answer ?? own
  const answer = isAnswer(said) ? said : null
  const answered = { ...invite, answer }
  if (invite.method === 'COUNTER') return { ...answered, ...proposalOf(account.id, answered, parsed.from?.value?.[0]?.address?.toLowerCase()) }
  return { ...answered, ...(here?.proposed && { proposed: here.proposed }) }
}

// Outlook's link to the meeting a mail is about, which it sends in place of an invitation to its own accounts.
const OUTLOOK_MEETING = /https:\/\/outlook\.(office365|office|live)\.com\/owa\/\S*path=\/calendar\/item/i

/**
 * What to ask about the meeting a mail is about, as `meetingIn` takes it: an invitation that cancels names its event; an
 * Outlook mail inviting to a meeting or calling one off without an invitation, which Outlook sends its own accounts with a
 * link in its place, is asked of Exchange by its `messageId`, and names the meeting by its title, in its subject or
 * Thread-Topic, and its organizer, who sent it. Null for other mail. It is asked apart from the message, as the calendar
 * may only learn of it after the mail has come.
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
 * The meeting a mail is about, as an invitation: one that cancels it, with `event`, its occurrence in the account's
 * calendar while that holds it marked called off (see `cancelledIn`), to remove from there; or, for Outlook's mail inviting
 * to it, the event Exchange links to the message (see `invitedIn`), answered there. Null when it is about none.
 * For a Microsoft account, Exchange says whether the mail invites to a meeting or calls one off and when it is, kept with
 * the message whether or not the meeting is still anywhere (meetingmail.js), and the calendar is asked only for the
 * occurrence then; where Exchange can't say, a Microsoft message with an ID is not matched by guesswork.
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

/** The meeting a mail is about, as `meetingIn` finds it in the calendar, or else the invitation it carries. */
export async function meetingOfMail(account: MailAccount, parsed: Parsed) {
  const invite = inviteOf(account, parsed)
  const ask = meetingAsk(parsed, invite)
  return ask ? meetingIn(account, ask) : invite
}

/**
 * The first of the newest few messages a search finds, in each of `accounts` in turn, that `read` gives something of:
 * the account, the message and what it gave. Null where none does.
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
 * The mail in the inbox that calls off the event `id`, as its card says: among the newest from its organizer that name
 * it, in the account whose calendar holds it. Asked while the calendar still holds it called off.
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
 * A meeting the account is invited to in its calendar as an invitation to it, with `event`, its occurrence there; one of a
 * series the invitation is about `alone` names it as its `occurrence`.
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

/** A meeting called off in the calendar as an invitation that cancels it, with `event`, its occurrence there. */
function fromCalendar(found: ReturnType<typeof calendars.cancelledIn>, topic?: string) {
  const read = found && calendars.event(found.id)
  if (!read) return null
  return {
    method: 'CANCEL',
    uid: found.uid,
    // Outlook puts the word for called off before the title it keeps in the calendar; the mail's topic is the title alone.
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
 * For mail that came back, the event whose invitation it was, from the calendars: { id, calendar, uid, summary, start,
 * end, allDay, booking }, where `booking` is the token of a booking made through the user's own booking link (its cancel
 * link, in the event's notes, on their server), or null; null when it wasn't an invitation, or the event has gone.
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
 * The files a message lists, each by its place among its parts. The images its HTML shows inline belong to the HTML, and
 * an invitation's calendar part, which has no name, shows as the invitation; an attached .ics stays a file. A delivery
 * report's own part shows as the bounce, and the message that came back is a file named after its subject; a read
 * receipt's parts show as the receipt. A version of the body other than its text and HTML, such as Gmail's AMP one, is
 * no file, unless it is named.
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

/** A file's name where its message gives none: an attached message is named after its subject, as an .eml file; the rest by their place. */
export function attachmentName(a: Pick<import('mailparser').Attachment, 'filename' | 'contentType' | 'content'>, index: number) {
  if (a.filename) return a.filename
  if (/^message\/rfc822$/i.test(a.contentType) && a.content) {
    const head = a.content
      .toString('utf8')
      .split(/\r?\n\r?\n/)[0]
      .replace(/\r?\n[ \t]+/g, ' ')
    const subject = head.match(/^subject:[ \t]*(.*)$/im)?.[1]
    return fileName(subject && libmime.decodeWords(subject), 'eml')
  }
  return `attachment-${index + 1}`
}

/** The files of a parsed message of `account` as the reader lists them, for saving them all: `filesOf` with the invitation, bounce and receipt it finds. */
export async function listedFiles(account: MailAccount, parsed: Parsed) {
  return filesOf(parsed, inviteOf(account, parsed), await bounceOf(parsed), await receiptOf(parsed))
}
