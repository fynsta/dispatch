import libmime from 'libmime'
import { ownAddresses } from './identities.ts'
import { settings } from '../settings.ts'
import * as cache from './cache.ts'
import { shownAction } from './actions.ts'
import { fromMail } from '../contacts/saved-names.ts'
import { addressIn, addressKey, ownBy, peopleIn } from '../text/addresses.ts'
import { codeOf } from './codes.ts'
import { headerIn, headOf, valuesOf } from '../text/mime.ts'
import { attachedFor } from '../bookings/flights.ts'
import { bookedIn, gmailAddsUntil } from '../bookings/inMail.ts'
import { checked } from './checked.ts'
import { bounceOf, isOriginal, isReport } from './bounce.ts'
import { isCalendarFile } from './filekinds.ts'
import { isReceiptPart, receiptAsked, receiptOf } from './receipts.ts'
import { invitationOf, inviteOf, learnOrganizer, meetingAsk } from './invitations.ts'
import * as calendars from '../calendar/calendars.ts'
import { keepLinks } from '../calendar/links.ts'
import { roleOf } from './folders.ts'
import { writtenTo } from './written.ts'
import { howToUnsubscribe, listOf } from './lists.ts'
import { writtenIn } from '../text/languages.ts'
import { ownOf } from './own.ts'
import { messageFileName } from '../text/filenames.ts'
import { t } from '../text/words.ts'
import { validatedMark } from '../trust/authentication.ts'
import { deceptiveLinks } from '../trust/deceptive.ts'
import { hintsOf, spamHintsOf } from '../trust/phishing.ts'
import { listedLinks } from '../trust/reputation.ts'
import { standingWarnings } from '../trust/warnings.ts'
import { isLocked } from '../trust/protect.ts'
import * as reach from '../net/reach.ts'
import * as log from '../log.ts'
import { failedWhy, type MailAccount } from './imap.ts'
import type { Message } from '../api/mail.ts'
import type { Person } from '../api/person.ts'
import { parse, type Parsed } from './messages.ts'
import { pagesOfEach } from './pages.ts'
import type { AddressObject, Attachment } from 'mailparser'
import * as messages from './messages.ts'

type Field = AddressObject | AddressObject[] | undefined
type Bounce = Awaited<ReturnType<typeof bounceOf>>

const people = (field: Field) => peopleIn(field).map(fromMail)

export async function readMessage(account: MailAccount, path: string, uid: number | string): Promise<Parsed> {
  try {
    return await messages.message(account, path, uid)
  } catch (error) {
    throw reach.unreachable(error) ? error : failedWhy(account, error as Error)
  }
}

export async function shownMessage(account: MailAccount, path: string, uid: number | string): Promise<Message> {
  const parsed = await readMessage(account, path, uid).catch((error) => fromCopy(account, path, uid, error))
  const inSpam = (await roleOf(account, path).catch(() => null)) === 'spam'
  const found = await enrich(parsed, account, writtenTo(), inSpam)
  learnOrganizer(account, parsed)
  for (const [kind, bookings] of Object.entries(found.holds))
    checked('its links to its events', () => keepLinks(account.id, parsed.messageId, kind, bookings), null)
  if (found.gmailAdds) calendars.hurry(account.id, Date.parse(found.gmailAdds))
  return messageOf(parsed, found)
}

async function fromCopy(account: MailAccount, path: string, uid: number | string, error: unknown): Promise<Parsed> {
  const m = cache.kept(account.id, path, Number(uid))
  if (!m?.headers || !(reach.unreachable(error) || m.body || m.html)) throw error
  log.warn('message: shown from the copy', { error })
  const parsed = await parse(Buffer.from(`${m.headers}\r\n\r\n`))
  return { ...parsed, html: m.html || false, text: m.body ?? m.snippet ?? '', security: null, offline: true }
}

export function deliveredTo(parsed: Pick<Parsed, 'headerLines' | 'to' | 'cc' | 'bcc'>, own: Iterable<string>): Person | undefined {
  const reached = valuesOf(parsed.headerLines.map((l) => l.line), 'delivered-to').map(addressIn)
  const isOwn = ownBy(own)
  const address = reached.findLast((a) => isOwn({ address: a })) ?? reached[0]
  const addressed = [parsed.to, parsed.cc, parsed.bcc].flatMap(people).map((p) => addressKey(p.address))
  return address && !addressed.includes(address) ? { address } : undefined
}

export type Found = Awaited<ReturnType<typeof enrich>>

export async function enrich(parsed: Parsed, account: MailAccount, written: ReadonlyMap<string, string>, inSpam: boolean) {
  const known = new Set(written.keys())
  const invitation = inviteOf(account, parsed)
  const meeting = meetingAsk(parsed, invitation)
  const bounce = await bounceOf(parsed).then((b) => b && { ...b, invitation: invitationOf(b, parsed.date) })
  const own = ownAddresses()
  const hintsKnowing = (people: Set<string>) => checked('who sent it', () => hintsOf(parsed, { account, known: people, own }), [])
  const sender = people(parsed.from)[0]?.address?.toLowerCase()
  const hints = [...hintsKnowing(known), ...(inSpam ? checked('why it is spam', () => spamHintsOf(parsed, { account, names: written }), []) : [])]
  const whenTrusted = hints.length && sender ? hintsKnowing(new Set([...known, sender])) : []
  const deceptive = checked('its links', () => deceptiveLinks(parsed, { own, account }), [])
  const unsafeLinks = checked('its links', () => listedLinks(parsed), [])
  const mark = checked('its brand mark', () => validatedMark(parsed, account), null)
  const standing = standingWarnings({ messageId: parsed.messageId, sender: sender ?? '', hints, whenTrusted, deceptive }, settings())
  const trusted = !standing.hints.length && !standing.deceptive.length && !unsafeLinks.length
  const bookings = trusted ? await bookedIn(parsed, account, people(parsed.from)[0]) : { flights: [], hotels: [], others: {} }
  const { flights, hotels, others } = bookings
  const holds = Object.fromEntries(Object.entries({ flights, hotels, ...others }).map(([kind, found]) => [kind, found.filter((b: object) => !('cancelled' in b))]))
  const receipt = await receiptOf(parsed)
  const pages = await pagesOfEach(parsed.attachments)
  return {
    pages,
    invite: invitation && !attachedFor(invitation, flights) ? invitation : null,
    meeting,
    bounce,
    hints,
    whenTrusted,
    deceptive,
    unsafeLinks,
    mark,
    receipt,
    asksReceipt: parsed.flags && receiptAsked(parsed, { flags: parsed.flags, own, careful: !trusted }),
    action: trusted && shownAction(parsed, parsed.html || null, account),
    code: trusted && !flights.length && !hotels.length && !Object.keys(others).length && codeOf({ subject: parsed.subject, text: parsed.text, html: parsed.html || null }),
    flights,
    hotels,
    others,
    holds,
    gmailAdds: gmailAddsUntil(account, parsed.date, Object.values(holds).flat()),
    language: checked('its language', () => writtenIn(ownOf(parsed)), undefined),
    list: listOf((parsed.headerLines ?? []).map((l) => l.line).join('\n')),
    unsubscribe: howToUnsubscribe(parsed, account),
    deliveredTo: deliveredTo(parsed, own),
  }
}

function messageOf(parsed: Parsed, found: Found): Message {
  const from: Person = people(parsed.from)[0] ?? {}
  const onBehalf = people(parsed.headers.get('sender') as Field)[0]
  const by = onBehalf?.address && from.address && onBehalf.address.toLowerCase() !== from.address.toLowerCase() ? onBehalf : null
  const { invite, meeting, bounce, hints, whenTrusted, deceptive, unsafeLinks, mark, receipt, asksReceipt, action, code, flights, hotels, others, gmailAdds, language, list, unsubscribe, pages, deliveredTo } = found
  return {
    subject: parsed.subject ?? '',
    from,
    ...(by && { by }),
    replyTo: people(parsed.replyTo),
    to: people(parsed.to),
    cc: people(parsed.cc),
    bcc: people(parsed.bcc),
    ...(deliveredTo && { deliveredTo }),
    date: parsed.date?.toJSON() ?? '',
    messageId: parsed.messageId,
    references: [parsed.references].flat().filter((id): id is string => Boolean(id)),
    html: parsed.html || null,
    text: parsed.text ?? '',
    ...(language && { language }),
    unsubscribe,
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
    ...(parsed.offline && { offline: true }),
    ...(action && { action }),
    ...(code && { code }),
    ...(flights.length && { flights }),
    ...(hotels.length && { hotels }),
    ...others,
    ...(gmailAdds && { gmailAdds }),
    ...(parsed.security && { security: parsed.security }),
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

export function filesOf(parsed: Pick<Parsed, 'attachments'>, invite: unknown, bounce: Bounce, receipt: unknown) {
  return parsed.attachments
    .map((a, index) => ({ ...a, index }))
    .filter(
      (a) =>
        !a.related &&
        !(a.alternative && !a.filename) &&
        !(invite && !a.filename && isCalendarFile(a)) &&
        !isReport(a) &&
        !(receipt && isReceiptPart(a)),
    )
    .map((a) => ({
      ...a,
      filename:
        a.filename ??
        (bounce && isOriginal(a)
          ? messageFileName(bounce.original?.subject, /headers$/i.test(a.contentType) ? 'txt' : 'eml', t)
          : attachmentName(a, a.index)),
    }))
}

export function attachmentName(a: Pick<Attachment, 'filename' | 'contentType' | 'content'>, index: number) {
  if (a.filename) return a.filename
  if (/^message\/rfc822$/i.test(a.contentType) && a.content) {
    const subject = headerIn(headOf(a.content.toString('utf8')), 'subject')
    return messageFileName(subject && libmime.decodeWords(subject), 'eml', t)
  }
  return `attachment-${index + 1}`
}

export async function listedFiles(account: MailAccount, parsed: Parsed) {
  return filesOf(parsed, inviteOf(account, parsed), await bounceOf(parsed), await receiptOf(parsed))
}
