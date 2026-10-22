import nodemailer from 'nodemailer'
import { randomUUID } from 'node:crypto'
import addressparser from 'nodemailer/lib/addressparser'
import MailComposer from 'nodemailer/lib/mail-composer'
import { getSecret, smimeIdentity } from './accounts.js'
import { needsAccess } from './apis.js'
import { htmlToText, isFormatted, messageHtml } from './format.js'
import { GRAPH_SEND_SCOPE, sendMime } from './graph.js'
import { sender } from './identities.js'
import { encryptionTo } from './keys.js'
import * as log from './log.js'
import { isLocal, saveToSent } from './mail.js'
import { accessToken } from './oauth.js'
import * as smime from './smime.js'

const addresses = (text) => addressparser(text ?? '', { flatten: true }).map((entry) => entry.address).filter(Boolean)

function transport(account, auth) {
  const { host, port } = account.smtp
  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    // Any other port must upgrade with STARTTLS, never fall back to plain text.
    requireTLS: port !== 465 && !isLocal(host),
    ignoreTLS: isLocal(host),
    auth,
    ...log.smtpTrace(account),
  })
}

async function auth(account) {
  return account.kind === 'password'
    ? { user: account.username || account.email, pass: getSecret(account.id) }
    : { type: 'OAuth2', user: account.email, accessToken: await accessToken(account) }
}

/** Logs in to the SMTP server with the given password without sending anything. */
export const verify = (account, pass) => transport(account, { user: account.username || account.email, pass }).verify()

/**
 * Images a quoted original carries as data: URIs, as mailparser gives them, go as parts of their own, which more mail apps
 * show.
 */
function withImageParts(html) {
  const parts = []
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
 * account's certificate, which must be for the address it is from; a draft never is. One to `encrypt` is encrypted, after
 * signing, to every recipient's certificate and the account's own, so its copy in Sent can be read; a draft to the
 * account's alone, so it doesn't sit readable on the server.
 */
export async function compose(account, draft, { keepBcc = false, forDrafts = false } = {}) {
  const formatted = isFormatted(draft.text, draft.quote)
  const { html, parts } = formatted ? withImageParts(messageHtml(draft.text ?? '', draft.quote)) : { parts: [] }
  // An image deleted from the text goes from the message too.
  const files = (draft.attachments ?? []).filter((a) => !a.cid || html?.includes(`cid:${a.cid}`))
  const from = await sender(account, draft.from)
  const identity = draft.sign && !forDrafts ? signingIdentity(account, from.address) : null
  const lock = draft.encrypt ? await encryptingTo(account, forDrafts ? [] : [draft.to, draft.cc, draft.bcc].flatMap(addresses)) : null
  const message = new MailComposer({
    from,
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    text: forDrafts || !formatted ? draft.text : htmlToText(html),
    html,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
    // Chosen beforehand only for a message to be reminded of; otherwise Nodemailer makes one.
    messageId: draft.messageId,
    attachments: [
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
    // A server may strip spaces at the ends of lines, which would break the signature; quoted-printable keeps them.
    ...(identity && { textEncoding: 'quoted-printable' }),
  }).compile()
  message.keepBcc = keepBcc || forDrafts
  const raw = await message.build()
  const signed = identity ? await smime.sign(raw, identity) : raw
  return lock ? smime.encrypt(signed, lock) : signed
}

/** The certificates to encrypt mail from the account to `recipients` with, its own first; an error says what is missing. */
async function encryptingTo(account, recipients) {
  const own = smimeIdentity(account.id)
  if (!own) throw new Error(`${account.email} has no certificate, which encrypted mail needs so you can read it later. Add one in its settings, or send it unencrypted.`)
  const { certificates, problem } = await encryptionTo(recipients)
  if (problem) throw new Error(`It can’t be encrypted. ${problem} Send it unencrypted, or without them.`)
  return [own.certificates[0], ...certificates]
}

/** The account's certificate, to sign mail from `address` with; an error says why there is none. */
function signingIdentity(account, address) {
  const identity = smimeIdentity(account.id)
  if (!identity) throw new Error(`${account.email} has no certificate to sign with. Add one in its settings, or send it unsigned.`)
  if (!identity.addresses.includes(address.toLowerCase())) throw new Error(`The certificate is for ${identity.addresses.join(', ')}, so it can’t sign mail from ${address}. Send it unsigned.`)
  return identity
}

/**
 * Sends the message. Once it has gone, nothing makes this fail: if its copy could not be saved to Sent, it resolves to
 * that error, so the message is not taken for unsent and sent again.
 */
export async function send(account, draft) {
  const recipients = [draft.to, draft.cc, draft.bcc].flatMap(addresses)
  if (!recipients.length) throw new Error('Add at least one recipient.')
  // Microsoft takes mail through Graph, which reads the recipients, Bcc included, from the message itself.
  if (account.kind === 'microsoft') {
    const token = await accessToken(account, GRAPH_SEND_SCOPE).catch((error) => {
      // AADSTS65001 and the like: the organisation's admin approved reading mail, not sending it.
      throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', 'Microsoft hasn’t allowed Dispatch to send from this account. Its settings in Dispatch ask again.', 'send') : error
    })
    await sendMime(token, await compose(account, draft, { keepBcc: true }))
    return log.info('send: sent', { account: account.id, via: 'graph', recipients: recipients.length })
  }
  const raw = await compose(account, draft)
  // Bounces go to the address it is from, as other mail clients do.
  const { address } = await sender(account, draft.from)
  await transport(account, await auth(account)).sendMail({ envelope: { from: address, to: recipients }, raw })
  log.info('send: sent', { account: account.id, via: account.smtp.host, recipients: recipients.length })
  // Gmail files what SMTP sends into Sent itself; other hosts need the copy appended.
  if (account.kind !== 'password') return
  try {
    await saveToSent(account, raw)
  } catch (e) {
    log.warn('send: sent, but not saved to Sent', { account: account.id, error: e })
    return e
  }
}
