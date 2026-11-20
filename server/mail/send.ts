import nodemailer from 'nodemailer'
import { randomUUID } from 'node:crypto'
import addressparser from 'nodemailer/lib/addressparser'
import MailComposer from 'nodemailer/lib/mail-composer'
import MimeNode from 'nodemailer/lib/mime-node'
import SMTPConnection from 'nodemailer/lib/smtp-connection'
import { getSecret } from '../secrets.ts'
import { pgpIdentity, smimeIdentity, type PgpIdentity, type SmimeIdentity } from '../trust/own-keys.ts'
import { graphToken, needsAccess } from '../accounts/apis.ts'
import { sendGmail } from './sendGmail.ts'
import { formatPerson, messageIdFor } from '../text/addresses.ts'
import { htmlToText } from '../text/html.ts'
import { GRAPH_SEND_SCOPE, SHARED_SEND_SCOPE } from '../accounts/graph.ts'
import { sendMime } from './graphmail.ts'
import { sender } from './identities.ts'
import { encryptionTo } from '../trust/keys.ts'
import * as log from '../log.ts'
import { expiring } from '../scheduler.ts'
import { DAY_MS } from '../text/dates.ts'
import * as pgp from '../trust/pgp.ts'
import { coverNote, protect } from '../trust/protect.ts'
import { sendRefused } from './sharedMailboxes.ts'
import * as smime from '../trust/smime.ts'
import { t } from '../text/words.ts'
import { providerOf, type MailProvider } from './providers.ts'
import type { MailAccount } from './imap.ts'
import type { Draft } from '../api/compose.js'
import type { Server } from '../api/accounts.js'
import { isFormatted, messageHtml, plainOf } from './markdown.ts'
import { isLoopback } from '../net/public-only.ts'
import { saveToSent } from './drafts.ts'
import { phrase } from '../text/i18n.ts'

export type Outgoing = Partial<Draft> & { replyTo?: string; messageId?: string; icalEvent?: { method: string; content: string } }

export type Refused = Error & { refused?: string[] }

const addresses = (text: string | undefined) => addressparser(text ?? '', { flatten: true }).map((entry) => entry.address).filter(Boolean)

/** `draft` with each address in To, Cc and Bcc once, whatever its case, where it first shows: To before Cc before Bcc. */
function eachOnce(draft: Outgoing): Outgoing {
  const seen = new Set<string>()
  const firstTime = (address: string) => !seen.has(address.toLowerCase()) && Boolean(seen.add(address.toLowerCase()))
  const kept = (line?: string) => addressparser(line ?? '', { flatten: true }).filter((p) => p.address && firstTime(p.address)).map(formatPerson).join(', ')
  return { ...draft, to: kept(draft.to), cc: kept(draft.cc), bcc: kept(draft.bcc) }
}

function reaching(account: MailAccount) {
  const { host, port } = (account.smtp as Server)
  return {
    host,
    port,
    secure: port === 465,
    // Other ports must upgrade with STARTTLS and never fall back to plain text.
    requireTLS: port !== 465 && !isLoopback(host),
    ignoreTLS: isLoopback(host),
    ...log.smtpTrace(account),
  }
}

const transport = (account: MailAccount, auth: { user: string; pass: string }) => nodemailer.createTransport({ ...reaching(account), auth })

const largestKnown = expiring<string, number | null>(DAY_MS) // account id → largest

/**
 * Largest message in bytes (as sent) the account's server accepts: the documented limit for Google and Microsoft, the
 * EHLO SIZE value (RFC 1870) for other SMTP servers, asked at most once a day. Null if the server gives no size or is
 * unreachable.
 */
export async function largest(account: MailAccount): Promise<number | null> {
  const known = providerOf(account).largest
  if (known) return known
  if (!account.smtp?.host) return null
  const kept = largestKnown.get(account.id)
  if (kept !== undefined) return kept
  const connection = new SMTPConnection({ ...reaching(account), connectionTimeout: 10_000, greetingTimeout: 10_000 })
  try {
    // Connecting sends EHLO (again after STARTTLS); no login needed.
    await new Promise((resolve, reject) => {
      connection.once('error', reject)
      connection.connect(resolve)
    })
    // The SIZE value from EHLO, which nodemailer doesn't expose; 0 if the server gave none.
    const said = (connection as any)._maxAllowedSize || null
    largestKnown.set(account.id, said)
    return said
  } catch (error) {
    log.warn('send: could not ask how large a message may be', { account: account.id, error })
    return null
  } finally {
    connection.close()
  }
}

/** Checks the password by logging in to the SMTP server; sends nothing. */
export const verify = (account: MailAccount, pass: string) => transport(account, { user: account.username || account.email, pass }).verify()

/** Moves data: URI images of a quoted original (as mailparser returns them) into separate MIME parts, which more mail apps display. */
function withImageParts(html: string) {
  const parts: { cid: string; contentType: string; content: Buffer; contentDisposition: 'inline'; filename: string }[] = []
  const replaced = html.replace(/(<img\b[^>]*?\bsrc\s*=\s*["']?)data:(image\/[\w.+-]+);base64,([^"'\s>]+)/gi, (_, start, contentType, data) => {
    const cid = `${randomUUID()}@dispatch`
    parts.push({ cid, contentType, content: Buffer.from(data, 'base64'), contentDisposition: 'inline', filename: `image-${parts.length + 1}.${contentType.split('/')[1].split('+')[0]}` })
    return `${start}cid:${cid}`
  })
  return { html: replaced, parts }
}

/**
 * Builds the message as MIME. Markdown text becomes HTML plus a plain-text alternative, with images in the text as
 * parts the HTML references; text with no formatting goes as plain text only. A draft keeps its Markdown as the text so
 * writing can continue, and keeps its Bcc line, which a sent message must not show.
 * `sign`: signed with the account's certificate, else its PGP key, which must be for the From address; drafts are never
 * signed. `encrypt`: encrypted to the certificate or PGP key of everyone in To and Cc (or of `encryptTo`) and the
 * account's own, so the copy in Sent stays readable; not to Bcc recipients, whom it would name (see `send`). A draft is
 * encrypted to the account alone so it isn't readable on the server. Mail from an address covered by the account's PGP
 * key carries an Autocrypt header so recipients' apps can encrypt replies. `protect` (password): for people
 * encryption can't reach, the message body is a note saying where to find it, and the text and files go into password
 * protected files (see protect.ts); a draft stays as written.
 */
export async function compose(account: MailAccount, draft: Outgoing, { keepBcc = false, forDrafts = false, encryptTo }: { keepBcc?: boolean; forDrafts?: boolean; encryptTo?: string[] } = {}): Promise<Buffer> {
  const formatted = isFormatted(draft.text, draft.quote)
  const { html, parts } = formatted ? withImageParts(messageHtml(draft.text ?? '', draft.quote)) : { parts: [] }
  // An image removed from the text is dropped from the message too.
  const files = (draft.attachments ?? []).filter((a) => !a.cid || html?.includes(`cid:${a.cid}`))
  const password = !forDrafts && !draft.encrypt ? draft.protect?.password : null
  const sealed = password
    ? await protect(
        {
          text: formatted ? htmlToText(html) : plainOf(draft.text),
          files: [...files.map((a) => ({ ...a, content: Buffer.from(a.content, 'base64') })), ...parts],
        },
        password,
      )
    : null
  const from = await sender(account, draft.from)
  const lock = draft.encrypt ? await encryptingTo(account, forDrafts ? [] : (encryptTo ?? [draft.to, draft.cc].flatMap(addresses))) : null
  const signer = draft.sign && !forDrafts ? signingWith(account, from.address, lock?.method) : null
  const own = pgpIdentity(account.id)
  const autocrypt = !forDrafts && own?.addresses.includes(from.address.toLowerCase()) ? await pgp.autocryptHeader(from.address.toLowerCase(), own.publicKey) : null
  const message = new MailComposer({
    from,
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    // A draft's text gets a trailing line break that reading it back strips again (`/api/draft`), so the last line's
    // break is always the user's own and never one Nodemailer added.
    text: sealed ? coverNote(sealed) : forDrafts ? `${draft.text ?? ''}\n` : formatted ? htmlToText(html) : plainOf(draft.text),
    html: sealed ? undefined : html,
    // Set only on mail the server sends to its owner (e.g. booking news), so replies go to whoever booked.
    replyTo: draft.replyTo,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
    // Chosen up front only for messages that need a reminder; otherwise Nodemailer generates the Message-ID.
    messageId: draft.messageId,
    attachments: sealed
      ? sealed.files
      : [
          ...files.map((a) => ({
            filename: a.filename,
            contentType: a.contentType,
            content: Buffer.from(a.content, 'base64'),
            ...(a.cid && { cid: a.cid, contentDisposition: 'inline' }),
          })),
          ...parts,
        ],
    // An invitation reply is attached as a calendar part beside the text, which calendar apps read.
    icalEvent: draft.icalEvent,
    headers: {
      ...(autocrypt && { Autocrypt: { prepared: true, value: autocrypt } }),
      // The message being forwarded (Apple Mail's header), used to mark it forwarded, also when sent from Drafts.
      ...(draft.forwarding && { 'X-Forwarded-Message-Id': draft.forwarding }),
      // Requests a read receipt to the From address (RFC 8098); see receipts.ts.
      ...(draft.receipt && { 'Disposition-Notification-To': from.address }),
      // Composer-only state, stored in Drafts so the composer can reopen it, and omitted from sent mail.
      ...(forDrafts && draft.remind && { 'X-Dispatch-Remind': draft.remind }),
      ...(forDrafts && typeof draft.sign === 'boolean' && { 'X-Dispatch-Sign': draft.sign ? 'yes' : 'no' }),
    },
    // A server may strip trailing spaces, which would break the signature; quoted-printable preserves them.
    ...((signer || lock) && { textEncoding: 'quoted-printable' }),
  }).compile()
  message.keepBcc = keepBcc || forDrafts
  const raw = await message.build()
  // PGP signs the content inside the encryption.
  if (lock?.method === 'pgp') return pgp.encrypt(raw, lock.keys as string[], signer?.method === 'pgp' ? signer.identity.key : undefined, gossipTo(lock.found, from.address, [draft.to, draft.cc]))
  const signed = !signer ? raw : signer.method === 'smime' ? await smime.sign(raw, signer.identity) : await pgp.sign(raw, signer.identity.key)
  return lock ? smime.encrypt(signed, lock.keys as Buffer[]) : signed
}

/**
 * Keys for Autocrypt-Gossip, which tells each recipient of a PGP message the others' keys: all To and Cc recipients except
 * the sender, when there is more than one. Bcc is excluded so nobody learns of it.
 */
function gossipTo(found: { address: string; key?: string | Buffer }[], sender: string, lists: (string | undefined)[]) {
  const together = [...new Set(lists.flatMap(addresses).map((a) => a.toLowerCase()))].filter((a) => a !== sender.toLowerCase())
  return together.length > 1 ? (found.filter((f) => together.includes(f.address)) as pgp.Carried[]) : []
}

/**
 * How to encrypt mail from the account to `recipients`: { method: 'smime' | 'pgp', keys } with the account's own
 * certificate or key first. S/MIME is used when it reaches everyone; the error names who can't be reached.
 */
async function encryptingTo(account: MailAccount, recipients: string[]) {
  const own = { smime: smimeIdentity(account.id), pgp: pgpIdentity(account.id) }
  if (!own.smime && !own.pgp) throw new Error(t('{account} has no certificate or PGP key, which encrypted mail needs so you can read it later. Add one in Settings → Accounts, or send it unencrypted.', { account: account.email }))
  const { method, keys, found, problem } = await encryptionTo(recipients, { smime: Boolean(own.smime), pgp: Boolean(own.pgp) })
  if (problem) throw new Error(t('It can’t be encrypted. {problem} Send it unencrypted, or without them.', { problem }))
  return { method, keys: [method === 'smime' ? own.smime!.certificates[0] : own.pgp!.publicKey, ...keys], found }
}

type Signer = { method: 'smime'; identity: SmimeIdentity } | { method: 'pgp'; identity: PgpIdentity }

/**
 * The signing key for mail from `address`: the account's certificate, else its PGP key, either of which must be for that
 * address; when the mail is also encrypted, the key of the same kind as `method`. The error says why there is none.
 */
function signingWith(account: MailAccount, address: string, method?: string | null) {
  const smimeId = smimeIdentity(account.id)
  const pgpId = pgpIdentity(account.id)
  const ways: Signer[] = [
    ...(smimeId ? [{ method: 'smime' as const, identity: smimeId }] : []),
    ...(pgpId ? [{ method: 'pgp' as const, identity: pgpId }] : []),
  ].filter((w) => !method || w.method === method)
  if (!ways.length) {
    const vars = { account: account.email }
    throw new Error(
      method === 'pgp'
        ? t('{account} has no PGP key to sign with. Add one in Settings → Accounts, or send it unsigned.', vars)
        : method === 'smime'
          ? t('{account} has no certificate to sign with. Add one in Settings → Accounts, or send it unsigned.', vars)
          : t('{account} has no certificate or PGP key to sign with. Add one in Settings → Accounts, or send it unsigned.', vars),
    )
  }
  const way = ways.find((w) => w.identity.addresses.includes(address.toLowerCase()))
  if (!way) {
    const vars = { addresses: ways[0].identity.addresses.join(', '), address }
    throw new Error(
      ways[0].method === 'pgp'
        ? t('The PGP key is for {addresses}, so it can’t sign mail from {address}. Send it unsigned.', vars)
        : t('The certificate is for {addresses}, so it can’t sign mail from {address}. Send it unsigned.', vars),
    )
  }
  return way
}

/** What became of a message that went: the Message-ID it went under, and why it went only in part, if it did. */
export type Went = { messageId: string; unsaved?: Refused }

/**
 * Sends the message and resolves to the Message-ID it went under, which Gmail chooses itself. Once it has gone, this
 * never throws: if the copy couldn't be saved to Sent, `unsaved` is that error (so the message isn't mistaken for unsent
 * and sent again); if the server refused some recipients, it is an error explaining why, with them as `refused`.
 */
export async function send(account: MailAccount, written: Outgoing): Promise<Went> {
  const draft = eachOnce(written)
  const recipients = [draft.to, draft.cc, draft.bcc].flatMap(addresses)
  if (!recipients.length) throw new Error(t('Add at least one recipient.'))
  // The Graph and Gmail APIs read the recipients, Bcc included, from the message itself.
  const apis = providerOf(account).sends !== 'smtp'
  // Bounces go to the From address (the SMTP envelope sender).
  const { address } = await sender(account, draft.from)
  const messageId = draft.messageId ?? messageIdFor(address)
  const hidden = draft.encrypt ? addresses(draft.bcc) : []
  if (!hidden.length) return wentAs(messageId, await deliver(account, await compose(account, { ...draft, messageId }, { keepBcc: apis }), { from: address, recipients, inReplyTo: draft.inReplyTo, bcc: draft.bcc }))
  // An encrypted message reveals its recipient keys to everyone who gets it, so each Bcc recipient gets a separate copy
  // encrypted to them and the visible recipients; the copy for the visible recipients, which also goes to Sent, names no
  // Bcc key (RFC 9787 §9.4). Through the APIs, which send to whoever a copy names, it names only them. The copies share
  // a Message-ID, except on Gmail, which gives each its own.
  const named = [draft.to, draft.cc].flatMap(addresses)
  const main = { ...draft, bcc: '', messageId }
  // All copies are built before any is sent, so one that can't be encrypted stops them all.
  const copies = [
    ...(named.length ? [{ raw: await compose(account, main), recipients: named }] : []),
    ...(await Promise.all(
      hidden.map(async (one) => ({ raw: await compose(account, apis ? { ...main, to: '', cc: '', bcc: one } : main, { keepBcc: apis, encryptTo: [...named, one] }), recipients: [one] })),
    )),
  ]
  const [first, ...rest] = copies
  const said = await deliver(account, first.raw, { from: address, recipients: first.recipients, inReplyTo: draft.inReplyTo })
  // After one copy has gone, a copy that fails is reported as refused rather than as an unsent message, which would trigger a resend.
  const refused = said.unsaved?.refused ? [said.unsaved] : []
  for (const copy of rest) {
    const went = await deliver(account, copy.raw, { from: address, recipients: copy.recipients, inReplyTo: draft.inReplyTo, toSent: false }).then(
      ({ unsaved }) => unsaved,
      (e) => Object.assign(e, { refused: copy.recipients }),
    )
    if (went?.refused) refused.push(went)
  }
  const unsaved = refused.length ? Object.assign(new Error([...new Set(refused.map((r) => r.message))].join('; ')), { refused: refused.flatMap((r) => r.refused ?? []) }) : said.unsaved
  return wentAs(messageId, { ...said, unsaved })
}

/** What became of a message sent as `chosen`: the Message-ID the provider gave it instead, if it did. */
const wentAs = (chosen: string, { messageId, unsaved }: Delivered): Went => ({ messageId: messageId ?? chosen, ...(unsaved && { unsaved }) })

/**
 * Sends a ready-made message `raw` from `from` to `recipients`: Microsoft through Graph and Gmail through its API (both
 * file the Sent copy themselves), others over SMTP, saving the copy to Sent unless `toSent` is false; the saved copy
 * shows `bcc`, like the APIs' copies. Resolves to the Message-ID Gmail gave it, and, like `send`, to the error that kept
 * the copy from Sent.
 */
export const deliver = (account: MailAccount, raw: Buffer, how: Delivery): Promise<Delivered> => delivering[providerOf(account).sends](account, raw, how)

type Delivery = { from: string; recipients: string[]; inReplyTo?: string; toSent?: boolean; bcc?: string }

type Delivered = Partial<Went>

const delivering: Record<MailProvider['sends'], (account: MailAccount, raw: Buffer, how: Delivery) => Promise<Delivered>> = {
  gmail: async (account, raw, { recipients, inReplyTo }) => {
    const messageId = await sendGmail(account, raw, { inReplyTo })
    log.info('send: sent', { account: account.id, via: 'gmail', recipients: recipients.length })
    return { messageId }
  },
  graph: async (account, raw, { recipients }) => {
    // Refused when the organization's admin approved reading mail but not sending it.
    const token = await graphToken(account, GRAPH_SEND_SCOPE, () => needsAccess('microsoft', phrase('Microsoft hasn’t allowed Dispatch to send from this account. Its settings in Dispatch ask again.'), 'send'))
    await sendMime(token, raw)
    log.info('send: sent', { account: account.id, via: 'graph', recipients: recipients.length })
    return {}
  },
  shared: async (account, raw, how) => {
    await sendShared(account, raw, how)
    return {}
  },
  smtp: async (account, raw, how) => ({ unsaved: await sendSmtp(account, raw, how) }),
}

/** A shared mailbox sends as itself through the account it was added through, and keeps the copy in its own Sent Items. */
async function sendShared(account: MailAccount, raw: Buffer, { recipients }: Delivery) {
  const token = await graphToken(account, SHARED_SEND_SCOPE, () => needsAccess('microsoft', `Microsoft hasn’t allowed Dispatch to send from shared mailboxes such as ${account.email}.`, 'shared'))
  try {
    await sendMime(token, raw, account.email)
    sendRefused(account, false)
    return log.info('send: sent', { account: account.id, via: 'graph', shared: true, recipients: recipients.length })
  } catch (error) {
    if ((error as { code?: string }).code !== 'ErrorSendAsDenied') throw error
  }
  // Without Send As permission, Send on Behalf is used: the message is sent from the member's own mailbox with the shared
  // address as From, which Exchange sends with the member as Sender, keeping the copy in the member's Sent Items.
  // Sending from another mailbox needs Mail.Send.Shared this way too, and the token for the shared mailbox is the member's.
  try {
    await sendMime(token, raw)
  } catch (caught) {
    const error = (caught as Error & { code?: string })
    if (error.code === 'ErrorSendAsDenied') sendRefused(account, true)
    throw error.code === 'ErrorSendAsDenied' ? Object.assign(new Error(t('Your organisation hasn’t let you send from {address}, as it or on its behalf. An Exchange admin can give you Send As or Send on Behalf rights to it.', { address: account.email })), { code: error.code }) : error
  }
  sendRefused(account, false, { onBehalf: true })
  log.info('send: sent', { account: account.id, via: 'graph', shared: true, onBehalf: true, recipients: recipients.length })
}

async function sendSmtp(account: MailAccount, raw: Buffer, { from, recipients, toSent = true, bcc }: Delivery) {
  const { rejected = [], rejectedErrors = [] } = await transport(account, { user: account.username || account.email, pass: getSecret(account.id) }).sendMail({ envelope: { from, to: recipients }, raw })
  log.info('send: sent', { account: account.id, via: account.smtp?.host, recipients: recipients.length, refused: rejected.length })
  // Nodemailer sends as soon as the server accepts any recipient; the ones it refused did not get the message, and that is reported.
  const refused = rejected.length ? Object.assign(new Error([...new Set(rejectedErrors.map((e) => e.response ?? e.message))].join('; ')), { refused: rejected }) : undefined
  if (!toSent) return refused
  try {
    await saveToSent(account, withBcc(raw, bcc))
  } catch (e) {
    log.warn('send: sent, but not saved to Sent', { account: account.id, error: e })
    return refused ?? (e as Error)
  }
  return refused
}

/** The message `raw` with a Bcc header for `bcc` prepended. A signature covers only the content, not the outer headers, so it stays valid. */
function withBcc(raw: Buffer, bcc?: string) {
  if (!addresses(bcc).length) return raw
  const node = new MimeNode()
  node.keepBcc = true
  node.setHeader('Bcc', (bcc as string))
  const line = (node.buildHeaders().match(/^Bcc:.*(?:\r\n[ \t].*)*/m) as RegExpMatchArray)[0]
  return Buffer.concat([Buffer.from(`${line}\r\n`), raw])
}
