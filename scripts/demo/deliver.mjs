// A message arriving in a demo's test inbox, as a driver's `deliver()` asks (helpers.js, record.cjs): appended to Dovecot
// as another mail server would deliver it, so that the connection idling in the inbox hears of it.
//   node scripts/demo/deliver.mjs '{ "to": "mila@test.local", "from": "Lena <lena@test.local>", "subject": "Hi", "html": "<p>Hi</p>" }'
import { rawMessage } from '../../test/fake-imap.ts'
import { imapAs } from './seeding.mjs'

const m = JSON.parse(process.argv[2])
const client = await imapAs(m.to)
await client.append(
  'INBOX',
  rawMessage({
    from: m.from,
    to: m.to,
    subject: m.subject,
    date: new Date(),
    messageId: `<${Date.now()}.${Math.random().toString(36).slice(2)}@demo.local>`,
    // More `headers`, such as a list's List-Id.
    headers: m.headers ?? [],
    contentType: `${m.html ? 'text/html' : 'text/plain'}; charset=utf-8`,
    body: m.html ?? m.text ?? '',
  }),
)
await client.logout()
