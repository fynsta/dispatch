import { rawMessage } from '../../test/fake-imap.ts'
import { imapAs } from '../../test/mail-servers.ts'
import { contentOf, DOVECOT } from './seeding.mjs'

const m = JSON.parse(process.argv[2])
const client = await imapAs(m.to, DOVECOT)
await client.append(
  'INBOX',
  rawMessage({
    from: m.from,
    to: m.to,
    subject: m.subject,
    date: new Date(),
    messageId: `<${Date.now()}.${Math.random().toString(36).slice(2)}@demo.local>`,
    headers: m.headers ?? [],
    ...(m.contentType ? { contentType: m.contentType, body: m.body } : contentOf(m)),
  }),
)
await client.logout()
