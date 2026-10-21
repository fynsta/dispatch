// A headless Dispatch backend with a Gmail account, for scripts/demo/run.sh with GMAIL=1: the server as it runs, but its
// IMAP host in memory (see hooks.mjs), seeded from DEMO_SEED, and Google's APIs answered here, so nothing leaves this Mac.
// The seed is the usual one, with `labels` ({ name, color }) and, per message, its `labels` and `thread` (an ID) besides.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FakeHost, GMAIL_FOLDERS, rawMessage } from '../../../test/fake-imap.js'

const { DEMO_PORT, DEMO_TOKEN, DEMO_SEED } = process.env
const seed = JSON.parse(readFileSync(DEMO_SEED, 'utf8'))
const labels = seed.labels ?? []

// Google: a token for any refresh token, and Gmail's labels with their colors; anything else it is not asked here.
const realFetch = globalThis.fetch
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input))
  if (url.host === 'oauth2.googleapis.com') return answer({ access_token: 'demo', expires_in: 3600, scope: 'https://mail.google.com/' })
  if (url.host === 'gmail.googleapis.com' && url.pathname.endsWith('/labels'))
    return answer({ labels: labels.map((l, i) => ({ id: `Label_${i}`, name: l.name, type: 'user', ...(l.color && { color: { backgroundColor: l.color, textColor: '#ffffff' } }) })) })
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init)
  return answer({ error: { message: 'Not in the demo.' } }, 404)
}

const host = new FakeHost('imap.gmail.com', { folders: [...GMAIL_FOLDERS, ...labels.map((l) => ({ path: l.name }))] })
// Each message is in All Mail, and in the inbox and the folder of each label it has, as Gmail shows it.
for (const m of seed.messages) {
  const date = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000)
  const all = host.add('[Gmail]/All Mail', {
    source: rawMessage({ from: m.from, to: `${seed.account.name} <${seed.account.email}>`, subject: m.subject, body: m.text, date }),
    flags: m.seen ? ['\\Seen'] : [],
    labels: ['\\Inbox', ...(m.labels ?? [])],
    threadId: m.thread ?? null,
    internalDate: date,
  })
  for (const path of ['INBOX', ...(m.labels ?? [])]) host.put(path, all)
}

const { saveAccount, setSecret, updateSettings } = await import('../../../server/accounts.js')
// A client registration, which signing in to Google needs; the token above is the demo's whatever it says.
const { userData } = await import('../../../test/electron.js')
writeFileSync(join(userData, 'oauth.json'), JSON.stringify({ google: { clientId: 'demo', clientSecret: 'demo' } }))
const account = saveAccount({ kind: 'google', name: seed.account.name, email: seed.account.email, username: seed.account.email, imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } })
setSecret(account.id, 'demo')
if (seed.signature) updateSettings({ signatures: { [account.id]: seed.signature } })

const { startServer } = await import('../../../server/index.js')
const server = await startServer({ port: Number(DEMO_PORT), token: DEMO_TOKEN, staticDir: fileURLToPath(new URL('../../../dist/ui', import.meta.url)) })
console.log(`Dispatch backend ready: ${server.url}`)
