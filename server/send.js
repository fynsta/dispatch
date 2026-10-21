import nodemailer from 'nodemailer'
import addressparser from 'nodemailer/lib/addressparser'
import MailComposer from 'nodemailer/lib/mail-composer'
import { getSecret } from './accounts.js'
import { GRAPH_SEND_SCOPE, sendMime } from './graph.js'
import * as log from './log.js'
import { isLocal, saveToSent } from './mail.js'
import { accessToken } from './oauth.js'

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

/** The message as MIME; a draft keeps its Bcc line, which a sent message must not show. */
export async function compose(account, draft, { keepBcc = false } = {}) {
  const message = new MailComposer({
    from: { name: account.name, address: account.email },
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    text: draft.text,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
    // Chosen beforehand only for a message to be reminded of; otherwise Nodemailer makes one.
    messageId: draft.messageId,
    attachments: (draft.attachments ?? []).map((a) => ({ filename: a.filename, contentType: a.contentType, content: Buffer.from(a.content, 'base64') })),
    // The answer to an invitation goes as a calendar part beside the text, which calendars read.
    icalEvent: draft.icalEvent,
  }).compile()
  message.keepBcc = keepBcc
  return message.build()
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
    await sendMime(await accessToken(account, GRAPH_SEND_SCOPE), await compose(account, draft, { keepBcc: true }))
    return log.info('send: sent', { account: account.id, via: 'graph', recipients: recipients.length })
  }
  const raw = await compose(account, draft)
  await transport(account, await auth(account)).sendMail({ envelope: { from: account.email, to: recipients }, raw })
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
