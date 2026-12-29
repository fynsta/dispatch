import nodemailer from 'nodemailer'
import { randomUUID } from 'node:crypto'
import MailComposer from 'nodemailer/lib/mail-composer'
import MimeNode from 'nodemailer/lib/mime-node'
import SMTPConnection from 'nodemailer/lib/smtp-connection'
import { getSecret } from '../secrets.ts'
import { pgpIdentity, smimeIdentity, type PgpIdentity, type SmimeIdentity } from '../trust/own-keys.ts'
import { graphToken, needsAccess } from '../accounts/apis.ts'
import { sendGmail } from './gmail.ts'
import { addressedTo, addressIn, entriesIn, isRecipient, messageIdFor } from '../text/addresses.ts'
import { htmlToText, writtenToText } from '../text/html.ts'
import { GRAPH_SEND_SCOPE, SHARED_SEND_SCOPE } from '../accounts/graph.ts'
import { sendMime } from './graphmail.ts'
import { sender } from './identities.ts'
import { encryptionTo } from '../trust/keys.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import { DAY_MS, SECOND_MS } from '../text/dates.ts'
import * as pgp from '../trust/pgp.ts'
import { coverNote, protect } from '../trust/protect.ts'
import { sendRefused } from './sharedMailboxes.ts'
import * as smime from '../trust/smime.ts'
import { t } from '../text/words.ts'
import { accountName, loginOf } from '../accounts/names.ts'
import { providerOf, type MailProvider } from './providers.ts'
import type { MailAccount } from './imap.ts'
import type { Draft } from '../api/compose.ts'
import type { Server } from '../api/accounts.ts'
import { markdownToHtml } from '../text/markdownToHtml.ts'
import { htmlIfFormatted, sentFiles } from './messageHtml.ts'
import { withoutEscapes } from '../text/markdown.ts'
import { isLoopback } from '../net/public-only.ts'
import { answeringHeader, saveToSent } from './drafts.ts'
import { phrase } from '../text/i18n.ts'

type Outgoing = Partial<Draft> & { replyTo?: string; messageId?: string; icalEvent?: { method: string; content: string } }

export type Refused = Error & { refused?: string[] }

const addresses = (line: string | undefined) => addressedTo({ to: line })

function eachOnce(draft: Outgoing): Outgoing {
  const seen = new Set<string>()
  const firstTime = (address: string) => !seen.has(address) && Boolean(seen.add(address))
  const kept = (line?: string) => entriesIn(line ?? '').filter((entry) => isRecipient(entry) && firstTime(addressIn(entry))).join(', ')
  return { ...draft, to: kept(draft.to), cc: kept(draft.cc), bcc: kept(draft.bcc) }
}

function reaching(account: MailAccount) {
  const { host, port } = (account.smtp as Server)
  return {
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465 && !isLoopback(host),
    ignoreTLS: isLoopback(host),
    ...log.smtpTrace(account),
  }
}

const transport = (account: MailAccount, auth: { user: string; pass: string }) => nodemailer.createTransport({ ...reaching(account), auth })

const largestKnown = expiring<string, number | null>(DAY_MS)

export async function largest(account: MailAccount): Promise<number | null> {
  const known = providerOf(account).largest
  if (known) return known
  if (!account.smtp?.host) return null
  const kept = largestKnown.get(account.id)
  if (kept !== undefined) return kept
  const connection = new SMTPConnection({ ...reaching(account), connectionTimeout: 10 * SECOND_MS, greetingTimeout: 10 * SECOND_MS })
  try {
    await new Promise((resolve, reject) => {
      connection.once('error', reject)
      connection.connect(resolve)
    })
    // Nodemailer doesn't expose the SIZE value from EHLO.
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

export const verify = (account: MailAccount, pass: string) => transport(account, { user: loginOf(account), pass }).verify()

function withImageParts(html: string) {
  const parts: { cid: string; contentType: string; content: Buffer; contentDisposition: 'inline'; filename: string }[] = []
  const replaced = html.replace(/(<img\b[^>]*?\bsrc\s*=\s*["']?)data:(image\/[\w.+-]+);base64,([^"'\s>]+)/gi, (_, start, contentType, data) => {
    const cid = `${randomUUID()}@dispatch`
    parts.push({ cid, contentType, content: Buffer.from(data, 'base64'), contentDisposition: 'inline', filename: `image-${parts.length + 1}.${contentType.split('/')[1].split('+')[0]}` })
    return `${start}cid:${cid}`
  })
  return { html: replaced, parts }
}

function contentOf({ text, quote, attachments = [] }: Outgoing) {
  const written = htmlIfFormatted(text, quote)
  const { html, parts } = written ? withImageParts(written) : { parts: [] }
  const files = sentFiles(attachments, html ?? '').map(({ filename, contentType, content, cid }) => ({
    filename,
    contentType,
    content: Buffer.from(content, 'base64'),
    ...(cid && { cid, contentDisposition: 'inline' as const }),
  }))
  return { html, text: html ? [writtenToText(markdownToHtml(text)), htmlToText(quote)].filter(Boolean).join('\n\n') : withoutEscapes(text), files: [...files, ...parts] }
}

export async function compose(account: MailAccount, draft: Outgoing, { keepBcc = false, forDrafts = false, encryptTo }: { keepBcc?: boolean; forDrafts?: boolean; encryptTo?: string[] } = {}): Promise<Buffer> {
  const { html, text, files } = contentOf(draft)
  const password = !forDrafts && !draft.encrypt ? draft.protect?.password : null
  const sealed = password ? await protect({ text, files }, password) : null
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
    text: sealed ? coverNote(sealed) : forDrafts ? `${draft.text ?? ''}\n` : text,
    html: sealed ? undefined : html,
    replyTo: draft.replyTo,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
    messageId: draft.messageId,
    attachments: sealed ? sealed.files : files,
    icalEvent: draft.icalEvent,
    headers: {
      ...(autocrypt && { Autocrypt: { prepared: true, value: autocrypt } }),
      ...(draft.forwarding && { 'X-Forwarded-Message-Id': draft.forwarding }),
      ...(forDrafts && draft.forward && { 'X-Dispatch-Forward': 'yes' }),
      ...(draft.receipt && { 'Disposition-Notification-To': from.address }),
      ...(forDrafts && draft.remind && { 'X-Dispatch-Remind': draft.remind }),
      ...(forDrafts && typeof draft.sign === 'boolean' && { 'X-Dispatch-Sign': draft.sign ? 'yes' : 'no' }),
      ...(forDrafts && draft.answering && { 'X-Dispatch-Answering': answeringHeader(draft.answering) }),
    },
    // A server may strip trailing spaces, which would break the signature; quoted-printable preserves them.
    ...((signer || lock) && { textEncoding: 'quoted-printable' }),
  }).compile()
  message.keepBcc = keepBcc || forDrafts
  const raw = await message.build()
  if (lock?.method === 'pgp') return pgp.encrypt(raw, lock.keys as string[], signer?.method === 'pgp' ? signer.identity.key : undefined, gossipTo(lock.found, from.address, [draft.to, draft.cc]))
  const signed = !signer ? raw : signer.method === 'smime' ? await smime.sign(raw, signer.identity) : await pgp.sign(raw, signer.identity.key)
  return lock ? smime.encrypt(signed, lock.keys as Buffer[]) : signed
}

function gossipTo(found: { address: string; key?: string | Buffer }[], sender: string, lists: (string | undefined)[]) {
  const together = [...new Set(lists.flatMap(addresses).map((a) => a.toLowerCase()))].filter((a) => a !== sender.toLowerCase())
  return together.length > 1 ? (found.filter((f) => together.includes(f.address)) as pgp.Carried[]) : []
}

async function encryptingTo(account: MailAccount, recipients: string[]) {
  const own = { smime: smimeIdentity(account.id), pgp: pgpIdentity(account.id) }
  if (!own.smime && !own.pgp) throw new Error(t('{account} has no certificate or PGP key to encrypt with. Add one in Settings → Accounts, or send it unencrypted.', { account: accountName(account) }))
  const { method, keys, found, problem } = await encryptionTo(recipients, { smime: Boolean(own.smime), pgp: Boolean(own.pgp) })
  if (problem) throw new Error(t('It can’t be encrypted. {problem} Send it unencrypted, or without them.', { problem }))
  return { method, keys: [method === 'smime' ? own.smime!.certificates[0] : own.pgp!.publicKey, ...keys], found }
}

type Signer = { method: 'smime'; identity: SmimeIdentity } | { method: 'pgp'; identity: PgpIdentity }

function signingWith(account: MailAccount, address: string, method?: string | null) {
  const smimeId = smimeIdentity(account.id)
  const pgpId = pgpIdentity(account.id)
  const ways: Signer[] = [
    ...(smimeId ? [{ method: 'smime' as const, identity: smimeId }] : []),
    ...(pgpId ? [{ method: 'pgp' as const, identity: pgpId }] : []),
  ].filter((w) => !method || w.method === method)
  if (!ways.length) {
    const vars = { account: accountName(account) }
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

export type Went = { messageId: string; unsaved?: Refused }

export async function send(account: MailAccount, written: Outgoing): Promise<Went> {
  const draft = eachOnce(written)
  if (!recipientsOf(draft).length) throw new Error(t('Add at least one recipient.'))
  const { address } = await sender(account, draft.from)
  const messageId = draft.messageId ?? messageIdFor(address)
  const deliverIt = draft.encrypt && addresses(draft.bcc).length ? deliverHidingBcc : deliverToAll
  const delivered = await deliverIt(account, { ...draft, messageId }, address)
  return { messageId: delivered.messageId ?? messageId, ...(delivered.unsaved && { unsaved: delivered.unsaved }) }
}

const recipientsOf = (draft: Outgoing) => [draft.to, draft.cc, draft.bcc].flatMap(addresses)
const sendsByApi = (account: MailAccount) => providerOf(account).sends !== 'smtp'

const deliverToAll = async (account: MailAccount, draft: Outgoing, from: string) =>
  deliver(account, await compose(account, draft, { keepBcc: sendsByApi(account) }), { from, recipients: recipientsOf(draft), inReplyTo: draft.inReplyTo, bcc: draft.bcc })

async function deliverHidingBcc(account: MailAccount, draft: Outgoing, from: string): Promise<Delivered> {
  const apis = sendsByApi(account)
  const hidden = addresses(draft.bcc)
  const named = [draft.to, draft.cc].flatMap(addresses)
  const main = { ...draft, bcc: '' }
  const copies = [
    ...(named.length ? [{ raw: await compose(account, main), recipients: named }] : []),
    ...(await Promise.all(
      hidden.map(async (one) => ({ raw: await compose(account, apis ? { ...main, to: '', cc: '', bcc: one } : main, { keepBcc: apis, encryptTo: [...named, one] }), recipients: [one] })),
    )),
  ]
  const [first, ...rest] = copies
  const said = await deliver(account, first.raw, { from, recipients: first.recipients, inReplyTo: draft.inReplyTo })
  const refused = said.unsaved?.refused ? [said.unsaved] : []
  for (const copy of rest) {
    const went = await deliver(account, copy.raw, { from, recipients: copy.recipients, inReplyTo: draft.inReplyTo, toSent: false }).then(
      ({ unsaved }) => unsaved,
      (e) => Object.assign(e, { refused: copy.recipients }),
    )
    if (went?.refused) refused.push(went)
  }
  return refused.length ? { ...said, unsaved: refusing(refused.flatMap((r) => r.refused ?? []), refused.map((r) => r.message)) } : said
}

const refusing = (refused: string[], reasons: string[]): Refused => Object.assign(new Error([...new Set(reasons)].join('; ')), { refused })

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
    const token = await graphToken(account, GRAPH_SEND_SCOPE, () => needsAccess('microsoft', phrase('Microsoft hasn’t allowed Dispatch to send from this account. Allow it in the account’s settings.'), 'send'))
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

async function sendShared(account: MailAccount, raw: Buffer, { recipients }: Delivery) {
  const token = await graphToken(account, SHARED_SEND_SCOPE, () => needsAccess('microsoft', `Microsoft hasn’t allowed Dispatch to send from shared mailboxes such as ${account.email}.`, 'shared'))
  try {
    await sendMime(token, raw, account.email)
    sendRefused(account, false)
    return log.info('send: sent', { account: account.id, via: 'graph', shared: true, recipients: recipients.length })
  } catch (error) {
    if ((error as { code?: string }).code !== 'ErrorSendAsDenied') throw error
  }
  try {
    await sendMime(token, raw)
  } catch (caught) {
    const error = (caught as Error & { code?: string })
    if (error.code === 'ErrorSendAsDenied') sendRefused(account, true)
    throw error.code === 'ErrorSendAsDenied' ? Object.assign(new Error(t('Your organization hasn’t let you send from {address}, as it or on its behalf. An Exchange admin can give you Send As or Send on Behalf rights to it.', { address: account.email })), { code: error.code }) : error
  }
  sendRefused(account, false, { onBehalf: true })
  log.info('send: sent', { account: account.id, via: 'graph', shared: true, onBehalf: true, recipients: recipients.length })
}

async function sendSmtp(account: MailAccount, raw: Buffer, { from, recipients, toSent = true, bcc }: Delivery) {
  const { rejected = [], rejectedErrors = [] } = await transport(account, { user: loginOf(account), pass: getSecret(account.id) }).sendMail({ envelope: { from, to: recipients }, raw })
  log.info('send: sent', { account: account.id, via: account.smtp?.host, recipients: recipients.length, refused: rejected.length })
  // Nodemailer sends as soon as the server accepts any recipient; the ones it refused did not get the message.
  const refused = rejected.length ? refusing(rejected, rejectedErrors.map((e) => e.response ?? e.message)) : undefined
  if (!toSent) return refused
  try {
    await saveToSent(account, withBcc(raw, bcc))
  } catch (e) {
    log.warn('send: sent, but not saved to Sent', { account: account.id, error: e })
    return refused ?? (e as Error)
  }
  return refused
}

function withBcc(raw: Buffer, bcc?: string) {
  if (!bcc || !addresses(bcc).length) return raw
  const node = new MimeNode()
  node.keepBcc = true
  node.setHeader('Bcc', bcc)
  const line = (node.buildHeaders().match(/^Bcc:.*(?:\r\n[ \t].*)*/m) as RegExpMatchArray)[0]
  return Buffer.concat([Buffer.from(`${line}\r\n`), raw])
}
