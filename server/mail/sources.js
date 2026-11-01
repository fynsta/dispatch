import libmime from 'libmime'
import { answers } from '../calendar/answers.js'
import { getAccount, listAccounts } from '../accounts/accounts.js'
import { settings } from '../settings.js'
import * as cache from './cache.js'
import * as calendars from '../calendar/calendars.js'
import { keepLinks } from '../calendar/links.js'
import * as feeds from '../feeds/feeds.js'
import { addressesOf } from '../accounts/identities.js'
import { actionOf } from './actions.js'
import { codeOf } from './codes.js'
import { flightsIn, spanned } from '../bookings/flights.js'
import { withChanges } from './flightChanges.js'
import { hotelsIn } from '../bookings/hotels.js'
import { GMAIL_ADDS } from '../bookings/bookings.js'
import { appointmentsIn, restaurantsIn, ticketsIn } from '../bookings/reservations.js'
import { trainsIn } from '../bookings/trains.js'
import { passesOf } from '../bookings/passes.js'
import { occurrenceUid, readInvite, inviteText } from '../calendar/invite.js'
import { proposalOf } from '../calendar/proposals.js'
import { meetingOf } from './meetingmail.js'
import { bounceOf, isOriginal, isReport } from './bounce.js'
import { isReceiptPart, receiptAsked, receiptOf } from './receipts.js'
import { publicAddress } from '../link.js'
import { listOf } from './lists.js'
import { fileName } from './mailfiles.js'
import * as mail from './mail.js'
import * as outbox from './outbox.js'
import { deceptiveLinks, hintsOf, validatedMark } from '../trust/phishing.js'
import { listedLinks } from '../trust/reputation.js'
import { isLocked } from '../trust/protect.js'
import { identities } from '../accounts/identities.js'
import { serversOnly, tokens } from './query.js'
import * as reach from '../reach.js'
import * as sync from './sync.js'
import * as log from '../log.js'
import { t } from '../words.js'

/** What a check of a message's safety finds, or `none` when the check itself fails: a message built to break it still opens. */
function checked(what, check, none) {
  try {
    return check()
  } catch (error) {
    log.warn(`message: could not check ${what}`, { error })
    return none
  }
}

/*
 * Where messages come from: each mail account, through mail.js and the copy of its mail in cache.js, and the feeds,
 * through feeds.js. The routes that list, read, flag and move messages ask a source, whichever kind it is; what only
 * mail has, such as replying, drafts, snoozing and muting, stays with mail.js and the accounts.
 *
 * A source: { id, email (what errors name it by), kind, folders(), page(path, at, split, oldest, size), search(path, q, deep, at, most), message(path, uid, { peek, writtenTo }),
 * conversation(path, { threadId, ids }), setFlag(path, uids, 'seen' | 'starred', value), move(path, items, to), restore(move), unread() }.
 */

/** @typedef {{ peek?: boolean, whole?: boolean, writtenTo?: () => Set<string> }} MessageOptions */

export const FEEDS = feeds.ID

/**
 * Whether feeds are on, in Settings → Feeds: off until turned on there, but on for whoever followed feeds before there was
 * the switch, so that theirs do not vanish.
 */
export const feedsOn = () => settings().feeds ?? feeds.list().length > 0

/** Every source: the mail accounts, then the feeds once they are on and one is followed. */
export const all = () => [...listAccounts().map(mailSource), ...(feedsOn() && feeds.list().length ? [feedSource] : [])]

/** The source with this ID; an account that no longer exists throws. */
export const sourceOf = (id) => (id === FEEDS ? feedSource : mailSource(getAccount(id)))

const PAGE = 50
// What reads each kind of booking from a message, besides flights and stays, by the name the message gives them.
const READERS = { trains: trainsIn, restaurants: restaurantsIn, tickets: ticketsIn, appointments: appointmentsIn }
/**
 * Until when Gmail may still put what a message books in the calendar, as an ISO time: for the mail of a Google account
 * whose calendars have events Gmail made, that came in the last few minutes and books something without its event yet;
 * null otherwise. Its calendars are fetched more often until then, so that the event shows as soon as Gmail has made it.
 */
export function gmailAddsUntil(account, date, bookings) {
  const until = new Date(date).getTime() + GMAIL_ADDS
  if (account.kind !== 'google' || !(until > Date.now()) || !bookings.some((b) => !b.event)) return null
  // Where Gmail has made no event, "Events from Gmail" is off in Google Calendar, or the mail books nothing it reads.
  if (!calendars.gmailMakesEvents(account.id)) return null
  calendars.hurry(account.id, until)
  return new Date(until).toISOString()
}

/** The kinds of booking a message may give, by the name it gives them (Booked in api/mail.d.ts). */
export const BOOKED = ['flights', 'hotels', ...Object.keys(READERS)]

/**
 * The messages of conversations ({ items, ids, threadId } each) beyond those their `items` name, in the folders the items
 * are in: the list loads a conversation's messages a page at a time, and Done, Delete, Move and Mute take all of it. With
 * `only`, a function of a conversation giving the folders to look in, any others. Where the server can't say, it is the items alone.
 */
export async function restOf(threads, only = (t) => t.items.map((i) => i.folder)) {
  const found = []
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
  ...listAccounts().map((a) => a.email),
  ...Object.values(settings().identities ?? {}).flatMap((list) => list.map((i) => i.email)),
]
const FLAGS = { seen: '\\Seen', starred: '\\Flagged' }

function mailSource(account) {
  return {
    id: account.id,
    email: account.email,
    kind: 'mail',
    account,
    folders: () => mail.folders(account),
    // A folder whose copy is complete answers from it, and syncs; its cursor is then `cache:` and the last message loaded.
    // With `split`, the inbox's mail is that of the splits it names (splits.js), which the copy knows; until the inbox is
    // all there, a split is its search on the server, and the inbox's own list all of the inbox.
    async page(path, at, split, oldest = false, size = PAGE) {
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
    search: (path, q, deep, at, most) => find(account, path, q, deep, at, most),
    // `writtenTo()` gives whom the user has written to, which tells mail that may not be from whom it says.
    async message(path, uid, /** @type {MessageOptions} */ { peek, writtenTo = () => new Set() } = {}) {
      let parsed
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
        throw reach.unreachable(error) ? error : mail.failedWhy(account, error)
      }
      // A group, as `Board: anna@x, ben@x;`, is its members, and `undisclosed-recipients:;` nobody.
      const people = (field) =>
        [field]
          .flat()
          .filter(Boolean)
          .flatMap((a) => a.value)
          .flatMap((v) => v.group ?? [v])
      const invite = inviteOf(account, parsed)
      const called = meetingAsk(parsed, invite)
      const bounce = await bounceOf(parsed).then((b) => b && { ...b, invitation: invitationOf(b, parsed.date) })
      const hints = checked(
        'who sent it',
        () => hintsOf(parsed, { account, known: writtenTo(), own: listAccounts().map((a) => a.email) }),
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
                  own: listAccounts().map((a) => a.email),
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
        actionOf(parsed.html, people(parsed.from)[0]?.address)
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
            () =>
              hotelsIn(
                { html: parsed.html, text: parsed.text, subject: parsed.subject, date: parsed.date },
                calendars.stayEvents,
              ),
            [],
          )
        : []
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
      for (const [kind, bookings] of Object.entries({ flights, hotels, ...booked }))
        checked('its links to its events', () => keepLinks(account.id, parsed.messageId, kind, bookings), null)
      const code = trusted && !flights.length && !hotels.length && !Object.keys(booked).length && codeOf(parsed)
      const gmailAdds = gmailAddsUntil(account, parsed.date, [...flights, ...hotels, ...Object.values(booked).flat()])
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
      const from = people(parsed.from)[0] ?? {}
      // Whoever sent it for the address it is from, as a member of a shared mailbox does on its behalf (Sender:).
      const onBehalf = people(parsed.headers.get('sender'))[0]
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
        date: parsed.date,
        messageId: parsed.messageId,
        references: [parsed.references].flat().filter(Boolean),
        // mailparser has already turned cid: images into data: URIs.
        html: parsed.html || null,
        text: parsed.text ?? '',
        // mailparser gathers the List-* headers under 'list'.
        unsubscribe: Boolean(parsed.headers.get('list')?.unsubscribe),
        // The list it came through, with the address that writes to it; see lists.js.
        ...(list && { list }),
        ...(invite && { invite }),
        // A meeting it invites to or says was called off, to ask Exchange and the calendars for: see meetingIn.
        ...(called && { meeting: called }),
        // Mail that came back: to whom it couldn't go, why, and the message it was; see bounce.js.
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
        // The one-time code it brings, to copy; never beside a booking or reasons to distrust it. See codes.js.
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
    async conversation(path, { threadId, ids }) {
      const folders = cache.isOpen() ? await mail.conversationFolders(account, path) : []
      if (folders.length && folders.every((p) => cache.folder(account.id, p)?.complete))
        return cache.conversation(account.id, folders, { threadId, ids })
      return mail.conversation(account, path, { threadId, ids })
    },
    // The messages of a conversation that are in `path` itself, from the copy where it has the whole folder.
    async inFolder(path, { threadId, ids }) {
      if (cache.isOpen() && cache.folder(account.id, path)?.complete)
        return cache.conversation(account.id, [path], { threadId, ids })
      return mail.inConversation(account, path, { threadId, ids })
    },
    // What the server cannot be told now waits in the outbox, and shows done in the copy.
    setFlag: (path, uids, flag, value) => outbox.flag(account, path, uids, FLAGS[flag], value),
    move: (path, items, to) => outbox.move(account, path, items, to),
    restore: (move) => outbox.restore(account, move),
    unread: () => mail.unread(account),
  }
}

const feedSource = {
  id: FEEDS,
  email: 'Feeds',
  kind: 'feeds',
  folders: async () => feeds.folders(),
  // The first page of a folder fetches its feeds, as a mail folder syncs; see feeds.soon.
  page: async (path, at, split, oldest) => {
    if (at == null) feeds.soon(path).catch(() => {})
    return feeds.page(path, at, oldest)
  },
  search: async (path, q, deep, at, most) => ({ messages: feeds.search(path, q, undefined, most) }),
  message: async (path, uid, /** @type {MessageOptions} */ { peek, whole } = {}) => feeds.message(uid, { peek, whole }),
  // An item is a conversation of its own.
  conversation: async () => [],
  inFolder: async () => [],
  setFlag: async (path, uids, flag, value) => feeds.setFlag(uids, flag, value),
  move: async (path, items, to) => feeds.move(path, items, to),
  restore: async (move) => feeds.restore(move),
  unread: async () => feeds.unread().INBOX,
}

/**
 * A message as the copy has it, for reading while its server cannot be reached: its HTML and plain text, if it is recent
 * enough to be kept, else its first lines, without attachments; the images its HTML shows from the message's own parts come from the copy too, as far as it kept them. Opening it marks it read,
 * as online, once the server answers.
 */
function fromCopy(account, path, uid, peek) {
  const m = cache.kept(account.id, path, Number(uid))
  if (!m) return null
  if (!peek && !m.seen) outbox.flag(account, path, [m.uid], '\\Seen', true).catch(() => {})
  const cc = [...(m.cc ?? '').matchAll(/(?:"?([^",<]*?)"?\s*)?<([^<>\s]+@[^<>\s]+)>/g)].map(([, name, address]) => ({
    name: name?.trim() || undefined,
    address,
  }))
  // Its links still go where they go while its server can't be reached, so the reader still asks before opening them.
  const deceptive = checked('its links', () => deceptiveLinks({ html: m.html, from: { value: [m.from] } }), [])
  return {
    subject: m.subject,
    from: m.from,
    replyTo: m.replyTo,
    to: m.to,
    cc,
    date: m.date,
    messageId: m.messageId,
    references: m.parents,
    html: m.html,
    text: m.body ?? m.snippet,
    unsafeLinks: listedLinks({ html: m.html, text: m.body ?? m.snippet }),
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
async function onServer(account, split) {
  const labels = account.kind === 'google'
  if (!split?.queries.some((q) => serversOnly(q, { labels }))) return split
  const queries = await Promise.all(
    split.queries.map(async (q) => {
      if (!serversOnly(q, { labels })) return q
      const found = await mail.search(account, 'INBOX', `${q} in:inbox`, split.own, SPLIT_MOST)
      return (
        found
          .filter((m) => m.messageId)
          .map((m) => `rfc822msgid:${m.messageId.replace(/^<|>$/g, '')}`)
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
function kept(account, path, at, split, oldest, size = PAGE) {
  const key = at ? String(at).slice('cache:'.length) : null
  const after = key
    ? { date: key.slice(0, key.lastIndexOf(' ')), uid: Number(key.slice(key.lastIndexOf(' ') + 1)) }
    : null
  const { messages, left } = cache.pageAfter(account.id, path, after, size, split, oldest)
  const last = messages.at(-1)
  return { messages, next: left ? `cache:${last.woke ?? last.date} ${last.uid}` : null, left }
}

/**
 * Searches an account's mail: in the copy, once its inbox is complete there, in every folder but Spam and Trash unless
 * `in:` says otherwise; else on the server, as for an operator the copy can't answer, such as larger:. The copy keeps the
 * plain text of recent mail only, so a search for words is `deeper`: the server can find them in older mail, which with
 * `deep` it is asked for. A page at a time, from `at`, the cursor of the page before: `cache:` and the last message shown,
 * or the server's (`mail.searchPage`). At most `most` to a page, if given.
 */
async function find(account, path, q, deep, at, most) {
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
    next: left
      ? `cache:${JSON.stringify({ date: last.date, uid: last.uid, folder: last.folder, id: last.messageId })}`
      : null,
    left,
    ...(!at && { deeper: everywhere || tokens(q).some((t) => !t.key) }),
  }
}

const ANSWERED = ['accepted', 'tentative', 'declined']

/**
 * The invitation in a parsed message, with how the user answered it: here, unless the account's calendar has an answer
 * given since (in Gmail, say), else as the calendar or the invitation says they did. Its `uid` is the one the account's
 * calendars know it by.
 * @returns {import('../api/calendar.js').Invite | null}
 */
export function inviteOf(account, parsed) {
  const ics = inviteText(parsed.attachments)
  const read = ics && readInvite(ics)
  if (!read) return null
  const occurrence = occurrenceUid(ics)
  const invite = occurrence && calendars.answerOf(account.id, occurrence) ? { ...read, uid: occurrence } : read
  const saved = answers()[`${account.id} ${invite.uid}`]
  const here = typeof saved === 'string' ? { answer: saved } : saved
  const calendar = calendars.answerOf(account.id, invite.uid)
  const mine = addressesOf(account)
  const own = invite.attendees.find((a) => mine.includes(a.address))?.status
  const answer =
    [here && calendar !== here.calendar ? calendar : null, here?.answer, calendar, own].find((a) =>
      ANSWERED.includes(a),
    ) ?? null
  if (invite.method === 'COUNTER') return { ...invite, answer, ...proposalOf(account.id, invite, parsed.from?.value?.[0]?.address?.toLowerCase()) }
  return { ...invite, answer, ...(here?.proposed && { proposed: here.proposed }) }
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
export function meetingAsk(parsed, invite) {
  if (invite) return invite.cancelled ? { uid: invite.uid, start: invite.start } : null
  if (!OUTLOOK_MEETING.test(parsed.text ?? '')) return null
  const from = [parsed.from]
    .flat()
    .filter(Boolean)
    .flatMap((a) => a.value)[0]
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
export async function meetingIn(account, /** @type {import('../api/mail.js').Message['meeting']} */ { uid, start, subject, topic, organizer, name, messageId } = {}) {
  if (uid) return fromCalendar(calendars.cancelledIn(account.id, { uid, start }), topic)
  const meeting = account.kind === 'microsoft' && messageId ? await meetingOf(account, messageId) : null
  if (!meeting) return account.kind === 'microsoft' && messageId ? null : fromCalendar(calendars.cancelledIn(account.id, { titles: [subject, topic], organizer }), topic)
  if (meeting.type === 'meetingRequest') return invited(calendars.invitedIn(account.id, meeting.eventId, meeting.start))
  if (meeting.type !== 'meetingCancelled' || !meeting.start) return null
  const found = calendars.cancelledIn(account.id, {
    titles: [subject, topic, meeting.subject],
    organizer,
    start: meeting.start,
  })
  return {
    method: 'CANCEL',
    uid: found?.uid ?? '',
    summary: topic || meeting.subject || subject,
    location: meeting.location,
    description: '',
    start: meeting.start,
    end: meeting.end,
    allDay: meeting.allDay,
    repeats: false,
    cancelled: true,
    organizer: { name, address: organizer },
    attendees: [],
    files: [],
    answer: null,
    ...(found && { event: found.id }),
  }
}

/** A meeting the account is invited to in its calendar as an invitation to it, with `event`, its occurrence there. */
function invited(found) {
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
    answer: ANSWERED.includes(found.answer) ? found.answer : null,
    event: found.id,
  }
}

/** A meeting called off in the calendar as an invitation that cancels it, with `event`, its occurrence there. */
function fromCalendar(found, topic) {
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
export function invitationOf(bounce, at) {
  for (const { address } of bounce.recipients) {
    const found = calendars.invitationTo(address, { uid: bounce.original?.uid, at: at ? Date.parse(at) : Date.now() })
    if (!found) continue
    const { description, ...event } = found
    const server = publicAddress()?.replace(/\/+$/, '')
    const cancel = String(description ?? '').match(/(https?:\/\/\S+?)\/book\/cancel\/([a-z0-9]+)/)
    return { ...event, booking: server && cancel?.[1] === server ? cancel[2] : null }
  }
  return null
}

/**
 * The files a message lists, each by its place among its parts. The images its HTML shows inline belong to the HTML, and
 * an invitation's calendar part, which has no name, shows as the invitation; an attached .ics stays a file. A delivery
 * report's own part shows as the bounce, and the message that came back is a file named after its subject; a read
 * receipt's parts show as the receipt.
 */
export function filesOf(parsed, invite, bounce, receipt) {
  return parsed.attachments
    .map((a, index) => ({ ...a, index }))
    .filter(
      (a) =>
        !a.related &&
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
export function attachmentName(a, index) {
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
export async function listedFiles(account, parsed) {
  return filesOf(parsed, inviteOf(account, parsed), await bounceOf(parsed), await receiptOf(parsed))
}
