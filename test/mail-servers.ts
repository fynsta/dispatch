// The mail servers test/servers.sh starts in Docker, and test accounts on them: every test file signs in as an address
// of its own, which Dovecot gives an empty mailbox, so files and runs never see each other's mail.
import { ImapFlow } from 'imapflow'
import { Client } from 'ldapts'
import nodemailer from 'nodemailer'
import { randomUUID } from 'node:crypto'
import { saveAccount } from '../server/accounts/accounts.ts'
import { setSecret } from '../server/secrets.ts'

// DISPATCH_TEST_PORTS moves every port by as much, for servers of one's own beside another's (see test/servers.sh).
const port = (n) => n + (Number(process.env.DISPATCH_TEST_PORTS) || 0)
export const IMAP = { host: 'localhost', port: port(31143) }
export const SMTP = { host: 'localhost', port: port(31025) }
export const SIEVE = { host: 'localhost', port: port(34190) }
export const LMTP = { host: 'localhost', port: port(31124) }
export const MAILPIT = `http://localhost:${port(31080)}`
export const CALDAV = `http://localhost:${port(31232)}/`
export const CARDDAV = CALDAV
export const LDAP = { url: `ldap://localhost:${port(31389)}`, base: 'dc=example,dc=com', admin: 'cn=admin,dc=example,dc=com', password: 'secret' }
export const PASSWORD = 'pass'

/** A new password account on the test servers, saved with its password. */
export function testAccount(name = 'Me Test') {
  const email = `t-${randomUUID().slice(0, 8)}@test.local`
  const account = saveAccount({ kind: 'password', name, email, username: email, imap: IMAP, smtp: SMTP })
  setSecret(account.id, PASSWORD)
  return account
}

/** A connection of the test's own, beside Dispatch's, to put mail in place and look at what Dispatch did. */
export async function seeder(account) {
  const client = new ImapFlow({ ...IMAP, secure: false, doSTARTTLS: false, auth: { user: account.email, pass: PASSWORD }, logger: false })
  client.on('error', () => {})
  await client.connect()
  return client
}

/** Waits for Dovecot, Mailpit, Radicale and OpenLDAP to take connections; Docker starts them in a few seconds. */
export async function serversReady(timeout = 45_000) {
  const until = Date.now() + timeout
  for (;;) {
    try {
      const client = new ImapFlow({ ...IMAP, secure: false, doSTARTTLS: false, auth: { user: 'ready@test.local', pass: PASSWORD }, logger: false })
      client.on('error', () => {})
      await client.connect()
      await client.logout()
      const response = await fetch(`${MAILPIT}/api/v1/info`)
      const calendars = await fetch(CALDAV, { method: 'OPTIONS' })
      const directory = new Client({ url: LDAP.url, connectTimeout: 2000 })
      await directory.bind(LDAP.admin, LDAP.password)
      await directory.unbind()
      if (response.ok && calendars.ok) return
    } catch (e) {
      if (Date.now() > until) throw new Error(`The test mail servers are not running; start them with test/servers.sh start (${e.message})`)
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

let counter = 0

/** A plain message as raw MIME. */
export function raw({
  from = 'Anna Schmidt <anna@example.com>',
  to,
  subject = 'Hello',
  id = `<m${++counter}-${randomUUID()}@test.local>`,
  parents = [],
  date = new Date(),
  body = 'Hi there.',
  headers = [],
  contentType = 'text/plain; charset=utf-8',
}) {
  return [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: ${id}`,
    ...(parents.length ? [`In-Reply-To: ${parents.at(-1)}`, `References: ${parents.join(' ')}`] : []),
    ...headers,
    'MIME-Version: 1.0',
    `Content-Type: ${contentType}`,
    '',
    body,
    '',
  ].join('\r\n')
}

/** Delivers a message to the account as its mail server would, through its Sieve script, unlike APPEND. */
export async function deliver(account, message) {
  const transport = nodemailer.createTransport({ ...LMTP, lmtp: true, ignoreTLS: true })
  await transport.sendMail({ envelope: { from: 'sender@example.com', to: account.email }, raw: message })
}

/** Mailpit's messages, newest first, with their envelope recipients. */
export async function delivered(query) {
  const response = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(query)}`)
  return (await response.json()).messages ?? []
}

/** One message as Mailpit received it, headers and all. */
export async function deliveredRaw(id) {
  return (await fetch(`${MAILPIT}/api/v1/message/${id}/raw`)).text()
}

/** Polls until `check` returns something truthy. */
export async function eventually(check, timeout = 10_000) {
  const until = Date.now() + timeout
  for (;;) {
    const result = await check()
    if (result) return result
    if (Date.now() > until) throw new Error('Timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}
