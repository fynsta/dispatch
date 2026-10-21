// Adds a test account to the demo backend and puts mail in its inbox, for scripts/demo/run.sh.
// What goes in is the default below, or DEMO_SEED, a JSON file of the same shape beside the driver (<driver>.seed.json).
import { ImapFlow } from 'imapflow'
import { readFileSync } from 'node:fs'

const { DEMO_PORT, DEMO_TOKEN, DEMO_IMAP, DEMO_SMTP, DEMO_SEED } = process.env

const seed = DEMO_SEED
  ? JSON.parse(readFileSync(DEMO_SEED, 'utf8'))
  : {
      account: { name: 'Mila Krause', email: 'mila@test.local' },
      signature: 'Mila Krause',
      messages: [
        { from: 'Lena Vogel <lena@test.local>', subject: 'Team offsite in May', text: 'Hi Mila,\n\nthree options for the offsite are below. Which week works for you?\n\nLena', minutesAgo: 240 },
        { from: 'Jonas Weber <jonas@test.local>', subject: 'Q3 numbers', text: 'Hi Mila,\n\nhere are the Q3 numbers.\n\nJonas', minutesAgo: 60 },
      ],
    }

const api = async (path, body) => {
  const response = await fetch(`http://127.0.0.1:${DEMO_PORT}/api/${path}`, {
    method: 'POST',
    headers: { 'x-dispatch-token': DEMO_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

const { name, email } = seed.account
const servers = { imap: { host: 'localhost', port: Number(DEMO_IMAP) }, smtp: { host: 'localhost', port: Number(DEMO_SMTP) } }

// Docker takes a few seconds to start the servers.
let account
for (let tries = 0; !account; tries++) {
  try {
    account = await api('accounts', { name, email, username: email, password: 'pass', ...servers })
  } catch (e) {
    if (tries > 40) throw e
    await new Promise((r) => setTimeout(r, 1000))
  }
}
if (seed.signature) await api('settings', { signatures: { [account.id]: seed.signature } })

const client = new ImapFlow({ ...servers.imap, secure: false, doSTARTTLS: false, auth: { user: email, pass: 'pass' }, logger: false })
await client.connect()
for (const m of seed.messages ?? []) {
  const date = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000).toUTCString()
  const headers = [`From: ${m.from}`, `To: ${name} <${email}>`, `Subject: ${m.subject}`, `Date: ${date}`, `Message-ID: <${crypto.randomUUID()}@test.local>`]
  const raw = [...headers, 'Content-Type: text/plain; charset=utf-8', '', m.text.replace(/\n/g, '\r\n'), ''].join('\r\n')
  await client.append('INBOX', raw)
}
await client.logout()
console.log(`Seeded ${email} with ${seed.messages?.length ?? 0} message(s).`)
