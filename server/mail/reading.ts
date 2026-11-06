import libmime from 'libmime'
import { listAccounts } from '../accounts/accounts.ts'
import { ownAddresses } from '../accounts/identities.ts'
import { settings } from '../settings.ts'
import * as cache from './cache.ts'
import * as calendars from '../calendar/calendars.ts'
import { actionOf } from './actions.ts'
import { fromMail } from '../contacts/saved-names.ts'
import { codeOf } from './codes.ts'
import { headerIn, headOf } from './mime.ts'
import { attachedFor, flightsIn, spanned } from '../bookings/flights.ts'
import { inFull, withChanges } from '../bookings/flightChanges.ts'
import { hotelsIn } from '../bookings/hotels.ts'
import { bookedEvents, flightEvents, stayEvents } from '../bookings/inCalendar.ts'
import { withStayChanges } from '../bookings/stayChanges.ts'
import { GMAIL_ADDS } from '../bookings/bookings.ts'
import { appointmentsIn, restaurantsIn, ticketsIn } from '../bookings/reservations.ts'
import { trainsIn } from '../bookings/trains.ts'
import { passesOf } from '../bookings/passes.ts'
import { eventsIn } from '../calendar/invite.ts'
import { bounceOf, isOriginal, isReport } from './bounce.ts'
import { isReceiptPart, receiptAsked, receiptOf } from './receipts.ts'
import { invitationOf, inviteOf, meetingAsk } from './invitations.ts'
import { listOf } from './lists.ts'
import { writtenIn } from '../languages.ts'
import { ownOf } from './own.ts'
import { fileName } from './mailfiles.ts'
import * as mail from './mail.ts'
import * as outbox from './outbox.ts'
import { providerOf } from './providers.ts'
import { deceptiveLinks, hintsOf, validatedMark } from '../trust/phishing.ts'
import { listedLinks } from '../trust/reputation.ts'
import { standingWarnings } from '../trust/warnings.ts'
import { isLocked } from '../trust/protect.ts'
import * as reach from '../reach.ts'
import * as log from '../log.ts'
import type { MailAccount } from './imap.ts'
import type { Message, Person } from '../api/mail.js'
import type { Parsed } from './messages.ts'
import { pagesOf } from './pages.ts'
import type { AddressObject, Attachment } from 'mailparser'

type Field = AddressObject | AddressObject[] | undefined
type Bounce = Awaited<ReturnType<typeof bounceOf>>

/** The people named in an address header: a group (`Board: anna@x, ben@x;`) expands to its members, and `undisclosed-recipients:;` to nobody. */
const people = (field: Field) =>
  [field]
    .flat()
    .filter((a) => a !== undefined)
    .flatMap((a) => a.value)
    .flatMap((v) => v.group ?? [v])
    .map(fromMail)

/** The result of a safety check on a message, or `none` if the check itself fails, so a message crafted to break it still opens. */
export function checked<T, N>(what: string, check: () => T, none: N): T | N {
  try {
    return check()
  } catch (error) {
    log.warn(`message: could not check ${what}`, { error })
    return none
  }
}

const markRead = (account: MailAccount, path: string, uid: number) => {
  if (!cache.kept(account.id, path, uid)?.seen) outbox.flag(account, path, [uid], '\\Seen', true).catch(() => {})
}

/**
 * A message in full, parsed: from its server, or from the copy's original while the server can't be reached (`offline`,
 * marked read once the server answers unless `peek`). A refusal comes in the server's own words.
 */
export async function readMessage(account: MailAccount, path: string, uid: number | string, { peek = false } = {}): Promise<Parsed> {
  try {
    const parsed = await mail.message(account, path, uid, { peek })
    if (parsed.offline && !peek) markRead(account, path, Number(uid))
    return parsed
  } catch (error) {
    throw reach.unreachable(error) ? error : mail.failedWhy(account, error as Error)
  }
}

/**
 * For the reader, a message `readMessage` failed to read with `error`, built from what the copy keeps of it: HTML and
 * plain text if recent enough to be stored, otherwise just its first lines, without attachments; inline images as far
 * as they were stored. Opening it marks it read, as online, once the server answers. Throws `error` again when the
 * copy has only its headers and the server answered.
 */
export function fromCopy(account: MailAccount, path: string, uid: number | string, error: unknown, peek?: boolean): Message {
  const m = cache.kept(account.id, path, Number(uid))
  if (!m || !(reach.unreachable(error) || m.body || m.html)) throw error
  if (!peek) markRead(account, path, m.uid)
  const deceptive = checked('its links', () => deceptiveLinks({ html: m.html || false, from: { value: [{ address: m.from.address, name: m.from.name ?? '' }] } } as Parsed), [])
  return {
    subject: m.subject,
    from: m.from,
    replyTo: m.replyTo,
    to: m.to,
    cc: m.cc,
    date: m.date,
    messageId: m.messageId ?? undefined,
    references: m.parents,
    html: m.html,
    text: m.body ?? m.snippet ?? '',
    unsafeLinks: listedLinks({ html: m.html || false, text: m.body ?? m.snippet } as Parsed),
    unsubscribe: false,
    attachments: [],
    ...(deceptive.length && { deceptive }),
    // Must not replace the server's version, which opening the message again fetches once the server is reachable.
    offline: true,
  }
}

// Readers for each kind of booking besides flights and stays, keyed by the name used in the message's `booked` data.
const READERS = { trains: trainsIn, restaurants: restaurantsIn, tickets: ticketsIn, appointments: appointmentsIn }

/** The kinds of booking a message may contain (see Booked in api/mail.d.ts). */
export const BOOKED = ['flights', 'hotels', ...(Object.keys(READERS) as (keyof typeof READERS)[])] as const

/**
 * ISO time until which Gmail may still add this message's booking to the calendar: for mail of a Google account whose
 * calendars contain Gmail-created events, that arrived in the last few minutes and books something with no event yet;
 * null otherwise. Calendars are to be fetched more often until then so the event shows as soon as Gmail creates it.
 */
export function gmailAddsUntil(account: MailAccount, date: string | Date | undefined, bookings: { event?: unknown }[]) {
  const until = new Date(date ?? NaN).getTime() + GMAIL_ADDS
  if (!providerOf(account).addsBookings || !(until > Date.now()) || !bookings.some((b) => !b.event)) return null
  // If Gmail has created no events, "Events from Gmail" is off in Google Calendar or the mail books nothing Gmail reads.
  if (!calendars.gmailMakesEvents(account.id)) return null
  return new Date(until).toISOString()
}

/** What `enrich` finds in a message. */
export type Found = Awaited<ReturnType<typeof enrich>>

/**
 * What the reader shows of a parsed message besides what it says: its invitation, bounce or receipt, reasons it may not
 * be from whom it claims and links that deceive, and, where nothing says to distrust it, what it books, the code it
 * carries and the page it points to. `known` are the people the user has written to, which helps judge mail that may
 * not be from whom it claims. `holds` is what it books, not what it cancels, by kind.
 */
export async function enrich(parsed: Parsed, account: MailAccount, known: Set<string>) {
  const invitation = inviteOf(account, parsed)
  const meeting = meetingAsk(parsed, invitation)
  const bounce = await bounceOf(parsed).then((b) => b && { ...b, invitation: invitationOf(b, parsed.date) })
  const own = listAccounts().map((a: MailAccount) => a.email)
  const hintsKnowing = (people: Set<string>) => checked('who sent it', () => hintsOf(parsed, { account, known: people, own }), [])
  const sender = people(parsed.from)[0]?.address?.toLowerCase()
  const hints = hintsKnowing(known)
  // What still holds when the user trusts the sender (someone they write to): that the provider couldn't confirm the
  // sender, and what a message the user forwarded claims.
  const whenTrusted = hints.length && sender ? hintsKnowing(new Set([...known, sender])) : []
  const deceptive = checked('its links', () => deceptiveLinks(parsed), [])
  const unsafeLinks = checked('its links', () => listedLinks(parsed), [])
  const mark = checked('its brand mark', () => validatedMark(parsed, account), null)
  const standing = standingWarnings({ messageId: parsed.messageId, sender: sender ?? '', hints, whenTrusted, deceptive }, settings())
  const trusted = !standing.hints.length && !standing.deceptive.length && !unsafeLinks.length
  const bookings = trusted ? await booked(parsed, account, sender) : { flights: [], hotels: [], others: {} }
  const { flights, hotels, others } = bookings
  const holds = Object.fromEntries(Object.entries({ flights, hotels, ...others }).map(([kind, found]) => [kind, found.filter((b: object) => !('cancelled' in b))]))
  const receipt = await receiptOf(parsed)
  const pages = await Promise.all(parsed.attachments.map((a) => pagesOf(a.content)))
  return {
    pages,
    // A flight's own event shows as that flight.
    invite: invitation && !attachedFor(invitation, flights) ? invitation : null,
    meeting,
    bounce,
    hints,
    whenTrusted,
    deceptive,
    unsafeLinks,
    mark,
    receipt,
    // Offline, flags are unknown, including whether a receipt was sent.
    asksReceipt: !parsed.offline && receiptAsked(parsed, { flags: parsed.flags, own: ownAddresses(), careful: !trusted }),
    action: trusted && actionOf(parsed.html || null, people(parsed.from)[0]?.address),
    // A cancellation number (such as a PIN) isn't a code to copy.
    code: trusted && !flights.length && !hotels.length && !Object.keys(others).length && codeOf({ subject: parsed.subject, text: parsed.text, html: parsed.html || null }),
    flights,
    hotels,
    others,
    holds,
    gmailAdds: gmailAddsUntil(account, parsed.date, Object.values(holds).flat()),
    language: checked('its language', () => writtenIn(ownOf(parsed)), undefined),
    list: listOf((parsed.headerLines ?? []).map((l) => l.line).join('\n')),
  }
}

/** The flights, stays and other bookings (trains, tables, tickets and appointments, kinds with none left out) a message makes. */
async function booked(parsed: Parsed, account: MailAccount, sender: string | undefined) {
  const said = { html: parsed.html, text: parsed.text, subject: parsed.subject, date: parsed.date }
  const mine = { messageId: parsed.messageId, sent: parsed.date }
  const passes = await passesOf(parsed.attachments)
  const flights = checked(
    'its flights',
    () => {
      const named = { ...said, sender: people(parsed.from)[0]?.name }
      const read = flightsIn({ ...named, passes, events: eventsIn(parsed.attachments) }, flightEvents, (made) => inFull(account.id, { ...named, ...mine }, made)).map(spanned)
      return withChanges(account.id, { ...named, ...mine, address: sender }, read)
    },
    [],
  )
  const hotels = checked('its hotels', () => withStayChanges(account.id, { ...mine, address: sender }, hotelsIn(said, stayEvents)), [])
  const others = Object.fromEntries(
    Object.entries(READERS).flatMap(([kind, readIn]) => {
      const found = checked(`its ${kind}`, () => readIn(said, (from, to, items) => bookedEvents(kind, from, to, items)), [])
      return found.length ? [[kind, found]] : []
    }),
  )
  return { flights, hotels, others }
}

/** A parsed message as the reader shows it, with what `enrich` found in it. */
export function messageOf(parsed: Parsed, found: Found): Message {
  const from: Person = people(parsed.from)[0] ?? {}
  // Who actually sent it on behalf of the From address, e.g. a shared mailbox member (Sender header).
  const onBehalf = people(parsed.headers.get('sender') as Field)[0]
  const by = onBehalf?.address && from.address && onBehalf.address.toLowerCase() !== from.address.toLowerCase() ? onBehalf : null
  const { invite, meeting, bounce, hints, whenTrusted, deceptive, unsafeLinks, mark, receipt, asksReceipt, action, code, flights, hotels, others, gmailAdds, language, list, pages } = found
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
    ...(list && { list }),
    ...(invite && { invite }),
    ...(meeting && { meeting }),
    ...(bounce && { bounce }),
    ...(hints.length && { hints }),
    ...(whenTrusted.length && { whenTrusted }),
    ...(deceptive.length && { deceptive }),
    ...(unsafeLinks.length && { unsafeLinks }),
    ...(mark && { mark }),
    ...(receipt && { receipt }),
    ...(asksReceipt && { asksReceipt }),
    // Marks a message built from the copy's original, which must not replace the server's version.
    ...(parsed.offline && { offline: true }),
    // The page it points to, the code to copy and what it books are never shown alongside reasons to distrust it.
    ...(action && { action }),
    ...(code && { code }),
    ...(flights.length && { flights }),
    ...(hotels.length && { hotels }),
    ...others,
    ...(gmailAdds && { gmailAdds }),
    ...(parsed.security && { security: parsed.security }),
    // A password-protected file is flagged as such, since its contents haven't been checked.
    attachments: filesOf(parsed, invite, bounce, receipt).map(({ index, filename, contentType, size, content }) => ({
      index,
      filename,
      contentType,
      size,
      ...(isLocked(content, filename) && { locked: true }),
      ...(pages[index] && { pages: pages[index] }),
    })),
  }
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
export function attachmentName(a: Pick<Attachment, 'filename' | 'contentType' | 'content'>, index: number) {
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
