// A headless Dispatch backend with Google and Microsoft accounts, for scripts/demo/run.sh with PROVIDERS=1 (or GMAIL=1):
// the server as it runs, but its IMAP hosts in memory (see hooks.mjs), seeded from DEMO_SEED, and Google's and Microsoft's
// sign-in and APIs answered here (apis.mjs), so nothing leaves this Mac. The seed is the usual one, with `kind` ('google',
// the default, or 'microsoft') on the account and each of `others`, `labels` ({ name, color }) and, per message, its
// `labels`, `thread` (an ID) and `messageId` besides; `contacts`, `allowed` and `taskLists` by account address, as
// apis.mjs takes them. The driver reaches the consent screen on DEMO_PROVIDERS.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FakeHost, GMAIL_FOLDERS, IMAP_FOLDERS, rawMessage } from '../../../test/fake-imap.js'
import { providers } from './apis.mjs'

const { DEMO_PORT, DEMO_TOKEN, DEMO_SEED, DEMO_PROVIDERS } = process.env
const seed = JSON.parse(readFileSync(DEMO_SEED, 'utf8'))
const labels = seed.labels ?? []
const accounts = [seed.account, ...(seed.others ?? [])].map((a) => ({ kind: 'google', ...a }))

// `taskLists` give tasks a `day` (from today) for a due day, as the other seeds' times are.
const dayOf = (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('sv')
const dated = (t) => ({ ...t, ...(t.day !== undefined && { due: dayOf(t.day) }), ...(t.steps && { steps: t.steps.map(dated) }) })
const taskLists = Object.fromEntries(Object.entries(seed.taskLists ?? {}).map(([email, lists]) => [email, lists.map((l) => ({ ...l, tasks: (l.tasks ?? []).map(dated) }))]))
const threads = Object.fromEntries((seed.messages ?? []).filter((m) => m.thread && m.messageId).map((m) => [m.thread, m.messageId]))
const fake = providers({ accounts, contacts: seed.contacts, allowed: seed.allowed, labels, taskLists, threads, realFetch: globalThis.fetch })
globalThis.fetch = fake.fetch
if (DEMO_PROVIDERS) fake.listen(Number(DEMO_PROVIDERS))

// The first account's mail; the others have none. Gmail's is in All Mail, and in the inbox and the folder of each label
// it has, as Gmail shows it.
const gmail = seed.account.kind !== 'microsoft'
const host = new FakeHost(gmail ? 'imap.gmail.com' : 'outlook.office365.com', { folders: gmail ? [...GMAIL_FOLDERS, ...labels.map((l) => ({ path: l.name }))] : IMAP_FOLDERS })
if (gmail && accounts.some((a) => a.kind === 'microsoft')) new FakeHost('outlook.office365.com')
if (!gmail && accounts.some((a) => a.kind === 'google')) new FakeHost('imap.gmail.com', { folders: GMAIL_FOLDERS })
for (const m of seed.messages ?? []) {
  const date = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000)
  const source = rawMessage({ from: m.from, to: `${seed.account.name} <${seed.account.email}>`, subject: m.subject, body: m.text, date, ...(m.messageId && { messageId: m.messageId }) })
  const flags = m.seen ? ['\\Seen'] : []
  if (!gmail) {
    host.add('INBOX', { source, flags, internalDate: date })
    continue
  }
  const all = host.add('[Gmail]/All Mail', { source, flags, labels: ['\\Inbox', ...(m.labels ?? [])], threadId: m.thread ?? null, internalDate: date })
  for (const path of ['INBOX', ...(m.labels ?? [])]) host.put(path, all)
}

const { saveAccount, setSecret, updateSettings } = await import('../../../server/accounts.js')
const { googleServers, microsoftServers } = await import('../../../server/discover.js')
// Client registrations, which signing in needs; the tokens are the demo's whatever they say.
const { userData } = await import('../../../test/electron.js')
writeFileSync(join(userData, 'oauth.json'), JSON.stringify({ google: { clientId: 'demo', clientSecret: 'demo' }, microsoft: { clientId: 'demo' } }))
const saved = accounts.map((a) => {
  const account = saveAccount({ ...(a.kind === 'google' ? googleServers() : microsoftServers(a.email)), kind: a.kind, name: a.name, email: a.email, username: a.email })
  setSecret(account.id, `demo:${a.email}`)
  return account
})
if (seed.signature) updateSettings({ signatures: { [saved[0].id]: seed.signature } })

const { startServer } = await import('../../../server/index.js')
const server = await startServer({ port: Number(DEMO_PORT), token: DEMO_TOKEN, staticDir: fileURLToPath(new URL('../../../dist/ui', import.meta.url)), openExternal: fake.openExternal })
console.log(`Dispatch backend ready: ${server.url}`)
