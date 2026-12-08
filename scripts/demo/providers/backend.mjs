import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { dateHeader, FakeHost, GMAIL_FOLDERS, IMAP_FOLDERS, rawMessage } from '../../../test/fake-imap.ts'
import { providers } from './apis.mjs'
import { calendarOf, contentOf, dayZero, dueOf, flagsOf, seedSettings } from '../seeding.mjs'

const { DEMO_PORT, DEMO_TOKEN, DEMO_SEED, DEMO_PROVIDERS } = process.env
const seed = JSON.parse(readFileSync(DEMO_SEED, 'utf8'))
const labels = seed.labels ?? []
const accounts = [seed.account, ...(seed.others ?? [])].map((a) => ({ kind: 'google', ...a }))
const sharedMailboxes = seed.shared ?? []

const dated = (t) => ({ ...t, ...(t.day != null && { due: dueOf(t.day) }), ...(t.steps && { steps: t.steps.map(dated) }) })
const taskLists = Object.fromEntries(Object.entries(seed.taskLists ?? {}).map(([email, lists]) => [email, lists.map((l) => ({ ...l, tasks: (l.tasks ?? []).map(dated) }))]))
const threads = Object.fromEntries((seed.messages ?? []).filter((m) => m.thread && m.messageId).map((m) => [m.thread, m.messageId]))
const staticDir = fileURLToPath(new URL('../../../dist/ui', import.meta.url))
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
const tagged = (seed.messages ?? []).filter((m) => m.categories && m.messageId).map((m) => ({ email: m.account ?? seed.account.email, messageId: m.messageId, categories: m.categories }))
const fake = providers({ accounts, categories: seed.categories, tagged, zero: dayZero(seed), calendars: seed.calendars, busy: seed.busy, vacation: seed.vacation, forwarding: seed.forwarding, signatures: seed.signatures ?? (seed.signature ? { [seed.account.email]: seed.signature } : {}), contacts: photographed, allowed: seed.allowed, denied: seed.denied, labels, taskLists, threads, files: seed.files, meetings: Object.fromEntries((seed.messages ?? []).filter((m) => m.meeting && m.messageId).map((m) => [m.messageId, { subject: m.subject, ...m.meeting }])), welcome: seed.welcome === true, gmailMail: {
  threadOf: (messageId) => hostsOf.google.box('[Gmail]/All Mail').messages.find((m) => m.envelope.messageId === messageId)?.threadId ?? null,
  sent: (source, threadId) => hostsOf.google.put('[Gmail]/Sent Mail', hostsOf.google.add('[Gmail]/All Mail', { source, flags: ['\\Seen'], labels: ['\\Sent'], threadId, internalDate: new Date() })),
}, slowDown: (delays) => {
  for (const host of [...Object.values(hostsOf), ...Object.values(sharedHosts)]) if (host) Object.assign(host.delays, delays)
}, groups: seed.groups, shared: sharedMailboxes, outlookMail: {
  sent: (from, source) => (sharedHosts[from] ?? hostsOf.microsoft)?.add('Sent', { source, flags: ['\\Seen'], internalDate: new Date() }),
}, realFetch: globalThis.fetch })
globalThis.fetch = (input, init) => {
  if (seed.phishingUrls && new URL(input).hostname === 'data.phishtank.com') {
    return Promise.resolve(new Response(gzipSync(JSON.stringify(seed.phishingUrls.map((url) => ({ url, verified: 'yes', online: 'yes' })))),
      { headers: { 'last-modified': new Date().toUTCString() } }))
  }
  return fake.fetch(input, init)
}
if (DEMO_PROVIDERS) fake.listen(Number(DEMO_PROVIDERS))

const hostsOf = {
  google: new FakeHost('imap.gmail.com', { folders: [...GMAIL_FOLDERS, { path: '[Gmail]/Important', flags: ['\\HasNoChildren', '\\Important'] }, ...labels.map((l) => ({ path: l.name }))] }),
  microsoft: accounts.some((a) => a.kind === 'microsoft') ? new FakeHost('outlook.office365.com', { folders: IMAP_FOLDERS }) : null,
}
const tokenOwner = (auth) => String(auth?.accessToken ?? '').replace(/^demo:/, '')
if (hostsOf.microsoft) hostsOf.microsoft.checkLogin = (auth) => (accounts.some((a) => a.kind === 'microsoft' && a.email === auth?.user) ? null : 'AUTHENTICATE failed.')
const sharedHosts = Object.fromEntries(
  sharedMailboxes.map((m) => {
    const host = new FakeHost('outlook.office365.com', { folders: IMAP_FOLDERS, user: m.email })
    host.checkLogin = (auth) => (m.members.includes(tokenOwner(auth)) ? null : 'AUTHENTICATE failed.')
    return [m.email, host]
  }),
)
function sourceOf(m, account, date) {
  const own = `${account.name} <${account.email}>`
  const fields = { from: m.from ?? own, to: m.to ?? own, cc: m.cc, subject: m.subject, date: dateHeader(date, m.zone), ...(m.messageId && { messageId: m.messageId }), inReplyTo: m.inReplyTo, references: m.references, headers: m.headers }
  const attachments = (m.attachments ?? []).map((a) => ({ type: 'application/pdf', text: a.filename, ...a }))
  return rawMessage({ ...fields, ...contentOf({ text: m.text, html: m.html, attachments, calendar: calendarOf(m, account, dayZero(seed)) }) })
}
for (const m of seed.messages ?? []) {
  const mailbox = sharedMailboxes.find((s) => s.email === m.account)
  const account = mailbox ? { kind: 'microsoft', ...mailbox } : accounts.find((a) => a.email === (m.account ?? seed.account.email))
  const host = mailbox ? sharedHosts[mailbox.email] : hostsOf[account.kind]
  const date = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000)
  const source = sourceOf(m, account, date)
  const flags = flagsOf(m)
  if (account.kind === 'microsoft') {
    host.add(m.draft ? 'Drafts' : m.sent ? 'Sent' : (m.folder ?? 'INBOX'), { source, flags, internalDate: date })
    continue
  }
  const own = m.draft ? ['\\Draft'] : m.sent ? ['\\Sent'] : ['\\Inbox']
  const all = host.add('[Gmail]/All Mail', { source, flags: flags.filter((f) => f !== '\\Draft'), labels: [...own, ...(m.important ? ['\\Important'] : []), ...(m.labels ?? [])], threadId: m.thread ?? null, internalDate: date })
  for (const path of [m.draft ? '[Gmail]/Drafts' : m.sent ? '[Gmail]/Sent Mail' : 'INBOX', ...(m.labels ?? []), ...(m.starred ? ['[Gmail]/Starred'] : []), ...(m.important ? ['[Gmail]/Important'] : [])]) host.put(path, all)
}

const { platform, userData } = await import('../../../test/platform.ts')
const { setPlatform } = await import('../../../server/platform.ts')
setPlatform(platform)
const { saveAccount } = await import('../../../server/accounts/accounts.ts')
const { setSecret } = await import('../../../server/secrets.ts')
const { updateSettings } = await import('../../../server/settings.ts')
const { googleServers, microsoftServers } = await import('../../../server/accounts/discover.ts')
writeFileSync(join(userData, 'oauth.json'), JSON.stringify({ google: { clientId: 'demo', clientSecret: 'demo' }, microsoft: { clientId: 'demo' } }))
const saved = (seed.welcome ? [] : accounts).map((a) => {
  const account = saveAccount({ ...(a.kind === 'google' ? googleServers() : microsoftServers(a.email)), kind: a.kind, name: a.name, email: a.email, username: a.email })
  setSecret(account.id, `demo:${a.email}`)
  return account
})
if (seed.signature && saved.length) updateSettings({ signatures: { [saved[0].id]: seed.signature } })

const { startServer } = await import('../../../server/index.ts')
const server = await startServer({ port: Number(DEMO_PORT), token: DEMO_TOKEN, staticDir, openExternal: fake.openExternal, keepCache: true })
console.log(`Dispatch backend ready: ${new URL(server.url).origin}/`)

await seedSettings(seed)
