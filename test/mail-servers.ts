import { ImapFlow } from 'imapflow'
import { Client } from 'ldapts'
import nodemailer from 'nodemailer'
import { randomUUID } from 'node:crypto'
import { vi } from 'vitest'
import { saveAccount } from '../server/accounts/accounts.ts'
import { setSecret } from '../server/secrets.ts'
import { rawMessage } from './fake-imap.ts'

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

export function testAccount(name = 'Me Test') {
  const email = `t-${randomUUID().slice(0, 8)}@test.local`
  const account = saveAccount({ kind: 'password', name, email, username: email, imap: IMAP, smtp: SMTP })
  setSecret(account.id, PASSWORD)
  return account
}

export async function imapAs(user, imap = IMAP) {
  const client = new ImapFlow({ ...imap, secure: false, doSTARTTLS: false, auth: { user, pass: PASSWORD }, logger: false })
  client.on('error', () => {})
  await client.connect()
  return client
}

export const seeder = (account) => imapAs(account.email)

export async function serversReady(timeout = 45_000) {
  const until = Date.now() + timeout
  for (;;) {
    try {
      await (await imapAs('ready@test.local')).logout()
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

export const raw = ({ id = `<${randomUUID()}@test.local>`, parents = [], date = new Date(), body = 'Hi there.', ...fields }) =>
  rawMessage({ ...fields, messageId: id, date, body: `${body}\r\n`, ...(parents.length && { inReplyTo: parents.at(-1), references: parents.join(' ') }) })

export async function deliver(account, message) {
  const transport = nodemailer.createTransport({ ...LMTP, lmtp: true, ignoreTLS: true })
  await transport.sendMail({ envelope: { from: 'sender@example.com', to: account.email }, raw: message })
}

export async function delivered(query) {
  const response = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(query)}`)
  return (await response.json()).messages ?? []
}

export async function deliveredRaw(id) {
  return (await fetch(`${MAILPIT}/api/v1/message/${id}/raw`)).text()
}

export const eventually = (check, timeout = 10_000) =>
  vi.waitFor(async () => (await check()) || Promise.reject(new Error('Not yet')), { timeout, interval: 200 })
