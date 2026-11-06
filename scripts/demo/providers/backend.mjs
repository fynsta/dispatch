// A headless Dispatch backend with Google and Microsoft accounts, for scripts/demo/run.sh with PROVIDERS=1 (or GMAIL=1):
// the server as it runs, but its IMAP hosts in memory (see hooks.mjs), seeded from DEMO_SEED, and Google's and Microsoft's
// sign-in and APIs answered here (apis.mjs), so nothing leaves this Mac. The seed is the usual one, with `kind` ('google',
// the default, or 'microsoft') on the account and each of `others`, `labels` ({ name, color }) and, per message, its
// `labels`, `thread` (an ID) and `messageId` besides; `contacts`, `allowed` and `taskLists` by account address, as
// apis.mjs takes them, and `calendars` and `vacation` likewise. A contact with `photo: true` gets a portrait, drawn here
// and served with the UI. The driver reaches the consent screen on DEMO_PROVIDERS. `settings`, `ai` and `feeds` are as
// seed.mjs takes them, set through the server's own routes once it runs. `groups` are the groups a Microsoft account
// writes to, by its address, as apis.mjs takes them. `shared` are Microsoft shared mailboxes,
// { email, name, members, send }: a mailbox of its own on Outlook's host, which only its `members` (addresses of the seed's
// Microsoft accounts) open, and send from unless `send` is false, and which a message's `account` may name; the driver adds them, as Dispatch has none at first.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { dateHeader, FakeHost, GMAIL_FOLDERS, IMAP_FOLDERS, rawMessage } from '../../../test/fake-imap.ts'
import { providers } from './apis.mjs'

const { DEMO_PORT, DEMO_TOKEN, DEMO_SEED, DEMO_PROVIDERS, DEMO_AI, DEMO_FEEDS } = process.env
const seed = JSON.parse(readFileSync(DEMO_SEED, 'utf8'))
const labels = seed.labels ?? []
const accounts = [seed.account, ...(seed.others ?? [])].map((a) => ({ kind: 'google', ...a }))
const sharedMailboxes = seed.shared ?? []

// `taskLists` give tasks a `day` (from today) for a due day, as the other seeds' times are.
const dayOf = (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('sv')
const dated = (t) => ({ ...t, ...(t.day !== undefined && { due: dayOf(t.day) }), ...(t.steps && { steps: t.steps.map(dated) }) })
const taskLists = Object.fromEntries(Object.entries(seed.taskLists ?? {}).map(([email, lists]) => [email, lists.map((l) => ({ ...l, tasks: (l.tasks ?? []).map(dated) }))]))
const threads = Object.fromEntries((seed.messages ?? []).filter((m) => m.thread && m.messageId).map((m) => [m.thread, m.messageId]))
const staticDir = fileURLToPath(new URL('../../../dist/ui', import.meta.url))
// A head and shoulders on a colour for a contact with `photo`, served by the backend with the UI.
const LOOKS = [
  { bg: ['#fde68a', '#f59e0b'], skin: '#f1c9a5', hair: '#3b2a20', shirt: '#2563eb', long: true },
  { bg: ['#bfdbfe', '#3b82f6'], skin: '#c68b62', hair: '#1f1a17', shirt: '#0f766e', long: false },
  { bg: ['#fbcfe8', '#ec4899'], skin: '#e8b996', hair: '#8a4b2a', shirt: '#7c3aed', long: true },
  { bg: ['#bbf7d0', '#22c55e'], skin: '#8d5a3b', hair: '#111827', shirt: '#b45309', long: false },
]
const portrait = ({ bg, skin, hair, shirt, long }, i) => `<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 96 96"><defs><linearGradient id="g${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg[0]}"/><stop offset="1" stop-color="${bg[1]}"/></linearGradient></defs><rect width="96" height="96" fill="url(#g${i})"/><ellipse cx="48" cy="100" rx="34" ry="28" fill="${shirt}"/><rect x="42" y="56" width="12" height="14" rx="5" fill="${skin}"/>${long ? `<path d="M26 52c-4-26 8-36 22-36s26 10 22 36c-2 10-4 14-4 14H30s-2-4-4-14z" fill="${hair}"/>` : ''}<ellipse cx="48" cy="46" rx="15" ry="17" fill="${skin}"/><path d="${long ? 'M32 44c0-14 8-20 17-20s15 6 15 18c-6-2-14-8-18-12-3 6-8 11-14 14z' : 'M32 42c-1-14 8-22 17-22s17 7 15 22c-3-7-8-10-16-10s-13 3-16 10z'}" fill="${hair}"/></svg>`
mkdirSync(join(staticDir, 'demo-avatars'), { recursive: true })
let drawn = 0
const photographed = Object.fromEntries(
  Object.entries(seed.contacts ?? {}).map(([email, book]) => [
    email,
    Object.fromEntries(Object.entries(book).map(([kind, list]) => [kind, list.map((c) => {
      if (!c.photo) return c
      const n = drawn++
      writeFileSync(join(staticDir, 'demo-avatars', `${n}.svg`), portrait(LOOKS[n % LOOKS.length], n))
      return { ...c, photo: `http://127.0.0.1:${DEMO_PORT}/demo-avatars/${n}.svg` }
    })])),
  ]),
)
const fake = providers({ accounts, calendars: seed.calendars, busy: seed.busy, vacation: seed.vacation, signatures: seed.signatures ?? (seed.signature ? { [seed.account.email]: seed.signature } : {}), contacts: photographed, allowed: seed.allowed, denied: seed.denied, labels, taskLists, threads, files: seed.files, meetings: Object.fromEntries((seed.messages ?? []).filter((m) => m.meeting && m.messageId).map((m) => [m.messageId, { subject: m.subject, ...m.meeting }])), welcome: seed.welcome === true, gmailMail: {
  threadOf: (messageId) => hostsOf.google.box('[Gmail]/All Mail').messages.find((m) => m.envelope.messageId === messageId)?.threadId ?? null,
  // As Gmail files what it sends: in All Mail, labelled Sent, and in the conversation it was sent into.
  sent: (source, threadId) => hostsOf.google.put('[Gmail]/Sent Mail', hostsOf.google.add('[Gmail]/All Mail', { source, flags: ['\\Seen'], labels: ['\\Sent'], threadId, internalDate: new Date() })),
}, groups: seed.groups, shared: sharedMailboxes, outlookMail: {
  // As Exchange files what Graph sends: in the Sent Items of the mailbox it went from.
  sent: (from, source) => (sharedHosts[from] ?? hostsOf.microsoft)?.add('Sent', { source, flags: ['\\Seen'], internalDate: new Date() }),
}, realFetch: globalThis.fetch })
globalThis.fetch = (input, init) => {
  // A public-list stand-in, so safety demos never need a provider account or live malicious URLs.
  if (seed.phishingUrls && new URL(input).hostname === 'data.phishtank.com') {
    return Promise.resolve(new Response(gzipSync(JSON.stringify(seed.phishingUrls.map((url) => ({ url, verified: 'yes', online: 'yes' })))),
      { headers: { 'last-modified': new Date().toUTCString() } }))
  }
  return fake.fetch(input, init)
}
if (DEMO_PROVIDERS) fake.listen(Number(DEMO_PROVIDERS))

// Each account's mail, on a host of its kind in memory: a message goes to the first account unless it names another by
// `account` (its address). Gmail's is in All Mail, and in the inbox and the folder of each label it has, as Gmail shows
// it, and in Starred when starred. A message has `from`, `subject`, `text` (and `html`), `minutesAgo`, `seen`, `starred`, `thread`, `messageId`,
// `inReplyTo`, `labels`, `headers`, `attachments` ({ filename, type, text }), `ics` (an invitation: { summary, start,
// minutes, location, organizer }), `meeting` (what Exchange says of it, with its `messageId`: see `meetings` in apis.mjs),
// `draft` and `sent` (the account's own, in Drafts or Sent), `important` (in Gmail's Important).
const hostsOf = {
  // Gmail marks Important \Important, which ImapFlow gives no special use.
  google: new FakeHost('imap.gmail.com', { folders: [...GMAIL_FOLDERS, { path: '[Gmail]/Important', flags: ['\\HasNoChildren', '\\Important'] }, ...labels.map((l) => ({ path: l.name }))] }),
  microsoft: accounts.some((a) => a.kind === 'microsoft') ? new FakeHost('outlook.office365.com', { folders: IMAP_FOLDERS }) : null,
}
// Outlook opens a mailbox for whoever signs in as its own address, and a shared mailbox for its members; any other
// address, no mailbox at all.
const tokenOwner = (auth) => String(auth?.accessToken ?? '').replace(/^demo:/, '')
if (hostsOf.microsoft) hostsOf.microsoft.checkLogin = (auth) => (accounts.some((a) => a.kind === 'microsoft' && a.email === auth?.user) ? null : 'AUTHENTICATE failed.')
const sharedHosts = Object.fromEntries(
  sharedMailboxes.map((m) => {
    const host = new FakeHost('outlook.office365.com', { folders: IMAP_FOLDERS, user: m.email })
    host.checkLogin = (auth) => (m.members.includes(tokenOwner(auth)) ? null : 'AUTHENTICATE failed.')
    return [m.email, host]
  }),
)
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
function sourceOf(m, account, date) {
  const own = `${account.name} <${account.email}>`
  const common = { from: m.from ?? own, to: m.to ?? own, cc: m.cc, subject: m.subject, date: dateHeader(date, m.zone), ...(m.messageId && { messageId: m.messageId }), inReplyTo: m.inReplyTo, references: m.references, headers: m.headers }
  const parts = []
  if (m.html) parts.push(['multipart/alternative; boundary="alt"', `--alt\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${m.text}\r\n--alt\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${m.html}\r\n--alt--`])
  const text = parts[0] ?? ['text/plain; charset=utf-8', m.text]
  let ics = null
  if (m.ics) {
    const at = new Date(Date.now() + (m.ics.day ?? 1) * 86_400_000)
    const [h, min] = (m.ics.at ?? '10:00').split(':').map(Number)
    at.setHours(h, min, 0, 0)
    const end = new Date(at.getTime() + (m.ics.minutes ?? 60) * 60_000)
    ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Demo//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT', `UID:${m.ics.uid ?? 'demo-invite'}@demo.test`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(at)}`, `DTEND:${stamp(end)}`, `SUMMARY:${m.ics.summary}`, ...(m.ics.location ? [`LOCATION:${m.ics.location}`] : []), `ORGANIZER;CN=${m.ics.organizer.name}:mailto:${m.ics.organizer.email}`, `ATTENDEE;CN=${account.name};PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${account.email}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
  }
  if (!m.attachments?.length && !ics) return rawMessage({ ...common, contentType: text[0], body: text[1] })
  const body = [`--mix\r\nContent-Type: ${text[0]}\r\n\r\n${text[1]}`]
  if (ics) body.push(`--mix\r\nContent-Type: text/calendar; method=REQUEST; charset=utf-8\r\n\r\n${ics}`)
  for (const a of m.attachments ?? []) body.push(`--mix\r\nContent-Type: ${a.type ?? 'application/pdf'}; name="${a.filename}"\r\nContent-Disposition: attachment; filename="${a.filename}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${a.base64 ?? Buffer.from(a.text ?? a.filename).toString('base64')}`)
  return rawMessage({ ...common, contentType: 'multipart/mixed; boundary="mix"', body: `${body.join('\r\n')}\r\n--mix--` })
}
for (const m of seed.messages ?? []) {
  const mailbox = sharedMailboxes.find((s) => s.email === m.account)
  const account = mailbox ? { kind: 'microsoft', ...mailbox } : accounts.find((a) => a.email === (m.account ?? seed.account.email))
  const host = mailbox ? sharedHosts[mailbox.email] : hostsOf[account.kind]
  const date = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000)
  const source = sourceOf(m, account, date)
  const flags = [...(m.seen || m.draft || m.sent ? ['\\Seen'] : []), ...(m.starred ? ['\\Flagged'] : []), ...(m.draft ? ['\\Draft'] : [])]
  if (account.kind === 'microsoft') {
    host.add(m.draft ? 'Drafts' : m.sent ? 'Sent' : 'INBOX', { source, flags, internalDate: date })
    continue
  }
  const own = m.draft ? ['\\Draft'] : m.sent ? ['\\Sent'] : ['\\Inbox']
  // As Gmail does, a draft has its label but no \\Draft flag.
  const all = host.add('[Gmail]/All Mail', { source, flags: flags.filter((f) => f !== '\\Draft'), labels: [...own, ...(m.important ? ['\\Important'] : []), ...(m.labels ?? [])], threadId: m.thread ?? null, internalDate: date })
  for (const path of [m.draft ? '[Gmail]/Drafts' : m.sent ? '[Gmail]/Sent Mail' : 'INBOX', ...(m.labels ?? []), ...(m.starred ? ['[Gmail]/Starred'] : []), ...(m.important ? ['[Gmail]/Important'] : [])]) host.put(path, all)
}

// The tests' platform (test/platform.ts): a throwaway data folder, given to the server before the accounts are saved there.
const { platform, userData } = await import('../../../test/platform.ts')
const { setPlatform } = await import('../../../server/platform.ts')
setPlatform(platform)
const { saveAccount } = await import('../../../server/accounts/accounts.ts')
const { setSecret } = await import('../../../server/secrets.ts')
const { updateSettings } = await import('../../../server/settings.ts')
const { googleServers, microsoftServers } = await import('../../../server/accounts/discover.ts')
// Client registrations, which signing in needs; the tokens are the demo's whatever they say.
writeFileSync(join(userData, 'oauth.json'), JSON.stringify({ google: { clientId: 'demo', clientSecret: 'demo' }, microsoft: { clientId: 'demo' } }))
// With `welcome`, Dispatch has no account yet: the driver signs in, and the consent screen allows what it asks for.
const saved = (seed.welcome ? [] : accounts).map((a) => {
  const account = saveAccount({ ...(a.kind === 'google' ? googleServers() : microsoftServers(a.email)), kind: a.kind, name: a.name, email: a.email, username: a.email })
  setSecret(account.id, `demo:${a.email}`)
  return account
})
if (seed.signature && saved.length) updateSettings({ signatures: { [saved[0].id]: seed.signature } })

const { startServer } = await import('../../../server/index.ts')
// It keeps a copy of mail, as the app does: the person panel and search count from it.
const server = await startServer({ port: Number(DEMO_PORT), token: DEMO_TOKEN, staticDir, openExternal: fake.openExternal, keepCache: true })
console.log(`Dispatch backend ready: ${new URL(server.url).origin}/`)

// The rest of the seed, as seed.mjs gives it: `settings`, `ai` (the stand-in on DEMO_AI) and `feeds` (served on DEMO_FEEDS).
const api = async (path, body, method = 'POST') => {
  const response = await fetch(`http://127.0.0.1:${DEMO_PORT}/api/${path}`, { method, headers: { 'x-dispatch-token': DEMO_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json()
}
if (seed.settings) await api('settings', seed.settings)
if (seed.ai) await api('ai', { on: true, provider: 'anthropic', url: DEMO_AI, key: 'sk-ant-demo-4f2a', style: seed.ai.style ?? '' }, 'PUT')
if (seed.feeds?.length) {
  await api('settings', { feeds: true })
  for (const name of seed.feedFolders ?? []) await api('feeds/folders', { name })
  for (const [n, feed] of seed.feeds.entries()) {
    // The feeds' site starts beside the backend, so the first tries may find it not yet there.
    let id
    for (let tries = 0; !id; tries++) {
      try {
        ;({ id } = await api('feeds', { url: `${DEMO_FEEDS}/${n}/feed.xml` }))
      } catch (e) {
        if (tries > 20) throw e
        await new Promise((r) => setTimeout(r, 500))
      }
    }
    if (feed.folder) await api(`feeds/${id}`, { folder: feed.folder }, 'PATCH')
  }
}
