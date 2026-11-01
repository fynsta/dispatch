import nodemailer from 'nodemailer'
import { randomUUID } from 'node:crypto'
import addressparser from 'nodemailer/lib/addressparser'
import MailComposer from 'nodemailer/lib/mail-composer'
import MimeNode from 'nodemailer/lib/mime-node'
import SMTPConnection from 'nodemailer/lib/smtp-connection'
import { getSecret } from '../secrets.ts'
import { pgpIdentity, smimeIdentity } from '../trust/own-keys.ts'
import { needsAccess, sendGmail } from '../accounts/apis.ts'
import { htmlToText, isFormatted, messageHtml, plainOf } from './format.ts'
import { GRAPH_SEND_SCOPE, SHARED_SEND_SCOPE, sendMime } from '../accounts/graph.ts'
import { sender } from '../accounts/identities.ts'
import { encryptionTo } from '../trust/keys.ts'
import * as log from '../log.ts'
import { isLocal, saveToSent } from './mail.ts'
import { accessToken } from '../accounts/oauth.ts'
import * as pgp from '../trust/pgp.ts'
import { coverNote, protect } from '../trust/protect.ts'
import { sendRefused } from '../accounts/shared.ts'
import * as smime from '../trust/smime.ts'
import { phrase, t } from '../words.ts'

export type MailAccount = import('./imap.ts').MailAccount

export type Outgoing = Partial<import('../api/compose.js').Draft> & { replyTo?: string; messageId?: string; icalEvent?: { method: string; content: string } }

export type Refused = Error & { refused?: string[] }

const addresses = (text: string | undefined) => addressparser(text ?? '', { flatten: true }).map((entry) => entry.address).filter(Boolean)

function reaching(account: MailAccount) {
  const { host, port } = (account.smtp as import('../api/accounts.js').Server)
  return {
    host,
    port,
    secure: port === 465,
    // Any other port must upgrade with STARTTLS, never fall back to plain text.
    requireTLS: port !== 465 && !isLocal(host),
    ignoreTLS: isLocal(host),
    ...log.smtpTrace(account),
  }
}

const transport = (account: MailAccount, auth: { user: string; pass: string }) => nodemailer.createTransport({ ...reaching(account), auth })

/** The largest message Gmail's API takes, and Exchange Online by default, encoded as it goes. */
export const PROVIDER_LARGEST = 35 * 1024 * 1024
const KEPT_LARGEST = 24 * 60 * 60_000
const largestKnown: Map<string, { largest: number | null; at: number }> = new Map() // account id → { largest, at }

/**
 * The largest message, in bytes as it goes, the account's server says it takes: Google's and Microsoft's as they say,
 * any other's as its SMTP server's EHLO says with SIZE (RFC 1870), asked once a day; null where it says nothing or can't
 * be reached.
 */
export async function largest(account: MailAccount): Promise<number | null> {
  if (account.kind === 'google' || account.kind === 'microsoft') return PROVIDER_LARGEST
  if (!account.smtp?.host) return null
  const kept = largestKnown.get(account.id)
  if (kept && kept.at > Date.now() - KEPT_LARGEST) return kept.largest
  const connection = new SMTPConnection({ ...reaching(account), connectionTimeout: 10_000, greetingTimeout: 10_000 })
  try {
    // Connecting says EHLO, again after STARTTLS; no need to log in.
    await new Promise((resolve, reject) => {
      connection.once('error', reject)
      connection.connect(resolve)
    })
    // What EHLO's SIZE said, which nodemailer keeps to itself; 0 where it gave no number.
    const said = (connection as any)._maxAllowedSize || null
    largestKnown.set(account.id, { largest: said, at: Date.now() })
    return said
  } catch (error) {
    log.warn('send: could not ask how large a message may be', { account: account.id, error })
    return null
  } finally {
    connection.close()
  }
}

/** Logs in to the SMTP server with the given password without sending anything. */
export const verify = (account: MailAccount, pass: string) => transport(account, { user: account.username || account.email, pass }).verify()

/**
 * Images a quoted original carries as data: URIs, as mailparser gives them, go as parts of their own, which more mail apps
 * show.
 */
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
 * The message as MIME: what was written, in Markdown, as HTML beside plain text made from it, with images in the text as
 * parts the HTML refers to; or, where nothing is formatted, as the plain text it is. A draft keeps its Markdown as the text,
 * to carry on writing, and its Bcc line, which a sent message must not show. A message to be `sign`ed is signed with the
 * account's certificate, or else its PGP key, which must be for the address it is from; a draft never is. One to
 * `encrypt` is encrypted to the certificate or PGP key of everyone in To and Cc, or of `encryptTo`, and the account's
 * own, so its copy in Sent can be read, but not to those in Bcc, whom it would name (see `send`); a draft to the
 * account's alone, so it doesn't sit readable on the server. Mail from an address the account's PGP
 * key is for carries it in an Autocrypt header, so the apps of those who get it can encrypt their answers. One to
 * `protect` with a password goes, for people encryption can't reach, as a line saying where it is, with its text and
 * files in files that open with the password (see protect.js); a draft stays as it was written.
 */
export async function compose(account: MailAccount, draft: Outgoing, { keepBcc = false, forDrafts = false, encryptTo }: { keepBcc?: boolean; forDrafts?: boolean; encryptTo?: string[] } = {}): Promise<Buffer> {
  const formatted = isFormatted(draft.text, draft.quote)
  const { html, parts } = formatted ? withImageParts(messageHtml(draft.text ?? '', draft.quote)) : { parts: [] }
  // An image deleted from the text goes from the message too.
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
    // A draft's text ends with a line break of its own, which reading it back takes off again (`/api/draft`): the break its
    // last line has is then its own, never one Nodemailer added to a text without it.
    text: sealed ? coverNote(sealed) : forDrafts ? `${draft.text ?? ''}\n` : formatted ? htmlToText(html) : plainOf(draft.text),
    html: sealed ? undefined : html,
    // Only the mail the server writes to its owner sets it: a booking's news, answered to whoever booked.
    replyTo: draft.replyTo,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
    // Chosen beforehand only for a message to be reminded of; otherwise Nodemailer makes one.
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
    // The answer to an invitation goes as a calendar part beside the text, which calendars read.
    icalEvent: draft.icalEvent,
    headers: {
      ...(autocrypt && { Autocrypt: { prepared: true, value: autocrypt } }),
      // Which message a forward passes on, as Apple Mail writes it, by which it is marked forwarded, also from Drafts.
      ...(draft.forwarding && { 'X-Forwarded-Message-Id': draft.forwarding }),
      // A read receipt asked for, to the address it is from (RFC 8098); see receipts.js.
      ...(draft.receipt && { 'Disposition-Notification-To': from.address }),
      // What only the composer knows, kept in Drafts for it to open again as it was, and not in mail that goes out.
      ...(forDrafts && draft.remind && { 'X-Dispatch-Remind': draft.remind }),
      ...(forDrafts && typeof draft.sign === 'boolean' && { 'X-Dispatch-Sign': draft.sign ? 'yes' : 'no' }),
    },
    // A server may strip spaces at the ends of lines, which would break the signature; quoted-printable keeps them.
    ...((signer || lock) && { textEncoding: 'quoted-printable' }),
  }).compile()
  message.keepBcc = keepBcc || forDrafts
  const raw = await message.build()
  // PGP signs inside what it encrypts.
  if (lock?.method === 'pgp') return pgp.encrypt(raw, lock.keys as string[], signer?.method === 'pgp' ? signer.identity.key : undefined, gossipTo(lock.found, from.address, [draft.to, draft.cc]))
  const signed = !signer ? raw : signer.method === 'smime' ? await smime.sign(raw, signer.identity) : await pgp.sign(raw, signer.identity.key)
  return lock ? smime.encrypt(signed, lock.keys as Buffer[]) : signed
}

/**
 * The keys to tell each of those a PGP message goes to about the others, as Autocrypt-Gossip does: those of all it goes to
 * in To and Cc but its sender, where that is more than one of them. Bcc is left out, so nobody learns of it.
 */
function gossipTo(found: { address: string; key?: string | Buffer }[], sender: string, lists: (string | undefined)[]) {
  const together = [...new Set(lists.flatMap(addresses).map((a) => a.toLowerCase()))].filter((a) => a !== sender.toLowerCase())
  return together.length > 1 ? (found.filter((f) => together.includes(f.address)) as pgp.Carried[]) : []
}

/**
 * How to encrypt mail from the account to `recipients`: { method: 'smime' | 'pgp', keys }, the account's own certificate
 * or key first, with S/MIME where it reaches them all; an error says who it can't reach.
 */
async function encryptingTo(account: MailAccount, recipients: string[]) {
  const own = { smime: smimeIdentity(account.id), pgp: pgpIdentity(account.id) }
  if (!own.smime && !own.pgp) throw new Error(t('{account} has no certificate or PGP key, which encrypted mail needs so you can read it later. Add one in Settings → Advanced, or send it unencrypted.', { account: account.email }))
  const { method, keys, found, problem } = await encryptionTo(recipients, { smime: Boolean(own.smime), pgp: Boolean(own.pgp) })
  if (problem) throw new Error(t('It can’t be encrypted. {problem} Send it unencrypted, or without them.', { problem }))
  return { method, keys: [method === 'smime' ? own.smime!.certificates[0] : own.pgp!.publicKey, ...keys], found }
}

type Signer = { method: 'smime'; identity: import('../trust/own-keys.ts').SmimeIdentity } | { method: 'pgp'; identity: import('../trust/own-keys.ts').PgpIdentity }

/**
 * What signs mail from `address`: the account's certificate, or else its PGP key, either for that address, and the one
 * of the kind it is encrypted with, `method`, where it is; an error says why there is none.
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
        ? t('{account} has no PGP key to sign with. Add one in Settings → Advanced, or send it unsigned.', vars)
        : method === 'smime'
          ? t('{account} has no certificate to sign with. Add one in Settings → Advanced, or send it unsigned.', vars)
          : t('{account} has no certificate or PGP key to sign with. Add one in Settings → Advanced, or send it unsigned.', vars),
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

/**
 * Sends the message. Once it has gone, nothing makes this fail: if its copy could not be saved to Sent, it resolves to
 * that error, so the message is not taken for unsent and sent again; if the server refused some of the recipients, to
 * an error saying why, with them as `refused`.
 */
export async function send(account: MailAccount, draft: Outgoing): Promise<Refused | void> {
  const recipients = [draft.to, draft.cc, draft.bcc].flatMap(addresses)
  if (!recipients.length) throw new Error(t('Add at least one recipient.'))
  // Microsoft's Graph and Gmail's API read the recipients, Bcc included, from the message itself.
  const apis = account.kind === 'microsoft' || account.kind === 'google'
  // Bounces go to the address it is from, as other mail clients do.
  const { address } = await sender(account, draft.from)
  const hidden = draft.encrypt ? addresses(draft.bcc) : []
  if (!hidden.length) return deliver(account, await compose(account, draft, { keepBcc: apis }), { from: address, recipients, inReplyTo: draft.inReplyTo, bcc: draft.bcc })
  // Encrypted, a message names the keys it is encrypted to to everyone who gets it, so those in Bcc each get a copy of
  // their own, encrypted to them and the rest, under the same Message-ID, and the one to the rest, which goes to Sent,
  // names none of them (RFC 9787 §9.4). Through the APIs, which send to whom a copy names, it names them alone.
  const named = [draft.to, draft.cc].flatMap(addresses)
  const main = { ...draft, bcc: '', messageId: draft.messageId ?? `<${randomUUID()}@${address.split('@')[1]}>` }
  // All are made before any goes, so that one that can't be encrypted keeps them all from going.
  const copies = [
    ...(named.length ? [{ raw: await compose(account, main), recipients: named }] : []),
    ...(await Promise.all(
      hidden.map(async (one) => ({ raw: await compose(account, apis ? { ...main, to: '', cc: '', bcc: one } : main, { keepBcc: apis, encryptTo: [...named, one] }), recipients: [one] })),
    )),
  ]
  const [first, ...rest] = copies
  const said = await deliver(account, first.raw, { from: address, recipients: first.recipients, inReplyTo: draft.inReplyTo })
  // Once one has gone, a copy that can't go is told as refused, not as the message unsent, which would send it again.
  const refused = said && said.refused ? [said] : []
  for (const copy of rest) {
    const went = await deliver(account, copy.raw, { from: address, recipients: copy.recipients, inReplyTo: draft.inReplyTo, toSent: false }).catch((e) => Object.assign(e, { refused: copy.recipients }))
    if (went?.refused) refused.push(went)
  }
  if (!refused.length) return said
  return Object.assign(new Error([...new Set(refused.map((r) => r.message))].join('; ')), { refused: refused.flatMap((r) => r.refused ?? []) })
}

/**
 * Sends a message already made, `raw`, from `from` to `recipients`: Microsoft's through Graph, Gmail's through its API,
 * which file the copy in Sent themselves, and the rest over SMTP, with the copy saved to Sent unless not `toSent`, where
 * it shows `bcc`, as the APIs' copies do. As `send`, it resolves to the error that kept the copy from Sent.
 */
export async function deliver(account: MailAccount, raw: Buffer,{ from, recipients, inReplyTo, toSent = true, bcc }: { from: string; recipients: string[]; inReplyTo?: string; toSent?: boolean; bcc?: string }): Promise<Refused | void> {
  if (account.kind === 'microsoft' && account.via) {
    // A shared mailbox sends as itself, through the account it was added through, and keeps the copy in its own Sent Items.
    const token = await accessToken(account, SHARED_SEND_SCOPE).catch((error) => {
      throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', `Microsoft hasn’t allowed Dispatch to send from shared mailboxes such as ${account.email}.`, 'shared') : error
    })
    try {
      await sendMime(token, raw, account.email)
      sendRefused(account, false)
      return log.info('send: sent', { account: account.id, via: 'graph', shared: true, recipients: recipients.length })
    } catch (error) {
      if ((error as { code?: string }).code !== 'ErrorSendAsDenied') throw error
    }
    // Without Send As, on the mailbox's behalf, which Send on Behalf allows: from the member's own mailbox with the shared
    // address as From, which Exchange sends with them as Sender, keeping the copy in their own Sent Items. Sending from
    // another mailbox takes Mail.Send.Shared this way too, and the token for the shared mailbox is the member's.
    try {
      await sendMime(token, raw)
    } catch (caught) {
      const error = (caught as Error & { code?: string })
      if (error.code === 'ErrorSendAsDenied') sendRefused(account, true)
      throw error.code === 'ErrorSendAsDenied' ? Object.assign(new Error(t('Your organisation hasn’t let you send from {address}, as it or on its behalf. An Exchange admin can give you Send As or Send on Behalf rights to it.', { address: account.email })), { code: error.code }) : error
    }
    sendRefused(account, false, { onBehalf: true })
    return log.info('send: sent', { account: account.id, via: 'graph', shared: true, onBehalf: true, recipients: recipients.length })
  }
  if (account.kind === 'microsoft') {
    const token = await accessToken(account, GRAPH_SEND_SCOPE).catch((error) => {
      // AADSTS65001 and the like: the organisation's admin approved reading mail, not sending it.
      throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', phrase('Microsoft hasn’t allowed Dispatch to send from this account. Its settings in Dispatch ask again.'), 'send') : error
    })
    await sendMime(token, raw)
    return log.info('send: sent', { account: account.id, via: 'graph', recipients: recipients.length })
  }
  if (account.kind === 'google') {
    await sendGmail(account, raw, { inReplyTo })
    return log.info('send: sent', { account: account.id, via: 'gmail', recipients: recipients.length })
  }
  const { rejected = [], rejectedErrors = [] } = await transport(account, { user: account.username || account.email, pass: getSecret(account.id) }).sendMail({ envelope: { from, to: recipients }, raw })
  log.info('send: sent', { account: account.id, via: account.smtp?.host, recipients: recipients.length, refused: rejected.length })
  // Nodemailer sends once the server takes any of the recipients; those it refused did not get it, which is said.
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

/**
 * The message `raw` with a Bcc line for `bcc` on top. A signature covers the content alone, not the headers outside it,
 * so it still holds.
 */
function withBcc(raw: Buffer, bcc?: string) {
  if (!addresses(bcc).length) return raw
  const node = new MimeNode()
  node.keepBcc = true
  node.setHeader('Bcc', (bcc as string))
  const line = (node.buildHeaders().match(/^Bcc:.*(?:\r\n[ \t].*)*/m) as RegExpMatchArray)[0]
  return Buffer.concat([Buffer.from(`${line}\r\n`), raw])
}
