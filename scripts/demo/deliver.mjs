// A message arriving in a demo's test inbox, as a driver's `deliver()` asks (helpers.js, record.cjs): appended to Dovecot
// as another mail server would deliver it, so that the connection idling in the inbox hears of it.
//   node scripts/demo/deliver.mjs '{ "to": "mila@test.local", "from": "Lena <lena@test.local>", "subject": "Hi", "html": "<p>Hi</p>" }'
import { ImapFlow } from 'imapflow'

const m = JSON.parse(process.argv[2])
const client = new ImapFlow({ host: 'localhost', port: Number(process.env.DEMO_IMAP), secure: false, doSTARTTLS: false, auth: { user: m.to, pass: 'pass' }, logger: false })
await client.connect()
const raw = [
  `From: ${m.from}`,
  `To: ${m.to}`,
  `Subject: ${m.subject}`,
  `Date: ${new Date().toUTCString()}`,
  `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@demo.local>`,
  // More `headers`, such as a list's List-Id.
  ...(m.headers ?? []),
  'MIME-Version: 1.0',
  `Content-Type: ${m.html ? 'text/html' : 'text/plain'}; charset=utf-8`,
  '',
  m.html ?? m.text ?? '',
].join('\r\n')
await client.append('INBOX', raw)
await client.logout()
