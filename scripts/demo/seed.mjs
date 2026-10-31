// Adds a test account to the demo backend and puts mail in its inbox, and events in its calendars, for scripts/demo/run.sh.
// What goes in is the default below, or DEMO_SEED, a JSON file of the same shape beside the driver (<driver>.seed.json).
import { ImapFlow } from 'imapflow'
import { Client } from 'ldapts'
import { readFileSync } from 'node:fs'

const { DEMO_PORT, DEMO_TOKEN, DEMO_IMAP, DEMO_SMTP, DEMO_CALDAV, DEMO_LDAP, DEMO_AI, DEMO_FEEDS, DEMO_SEED } = process.env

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

const api = async (path, body, method = 'POST') => {
  const response = await fetch(`http://127.0.0.1:${DEMO_PORT}/api/${path}`, {
    method,
    headers: { 'x-dispatch-token': DEMO_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

const { name, email } = seed.account
const servers = { imap: { host: 'localhost', port: Number(DEMO_IMAP) }, smtp: { host: 'localhost', port: Number(DEMO_SMTP) } }

// `shared`: folders other users share with the account, { owner, folder, rights, messages }: the owner's `folder` (INBOX
// for their inbox) holding `messages` ({ from, subject, text, minutesAgo, seen }), shared with RFC 4314's `rights` (`lrs`
// to read it only). Done first, as Dovecot learns what is shared with a user only as a connection begins.
for (const share of seed.shared ?? []) {
  let owner
  for (let tries = 0; !owner; tries++) {
    try {
      owner = new ImapFlow({ ...servers.imap, secure: false, doSTARTTLS: false, auth: { user: share.owner, pass: 'pass' }, logger: false })
      owner.on('error', () => {})
      await owner.connect()
    } catch (e) {
      owner = null
      if (tries > 40) throw e
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  if (share.folder !== 'INBOX') await owner.mailboxCreate(share.folder).catch(() => {})
  for (const m of share.messages ?? []) {
    const sent = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000)
    const headers = [`From: ${m.from}`, `To: ${share.owner}`, `Subject: ${m.subject}`, `Date: ${sent.toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@test.local>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8']
    await owner.append(share.folder, [...headers, '', (m.text ?? '').replace(/\r?\n/g, '\r\n')].join('\r\n'), m.seen ? ['\\Seen'] : [], sent)
  }
  // As ImapFlow's own commands do, the answer is let go, or no other command would go.
  ;(await owner.exec('SETACL', [{ type: 'STRING', value: share.folder }, { type: 'STRING', value: email }, { type: 'STRING', value: share.rights }])).next()
  await owner.logout()
}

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
// `identities`: more addresses ({ name, email }) the account sends from, as Settings → Identities adds them.
if (seed.identities) await api('settings', { identities: { [account.id]: seed.identities } })
// `settings`: more of Settings to begin with, as the app saves them, such as `searches`.
if (seed.settings) await api('settings', seed.settings)
// `identities`: more addresses the account sends from ({ name, email }), as Settings → Accounts → Send as adds them.
if (seed.identities) await api('settings', { identities: { [account.id]: seed.identities } })

// `others`: more accounts ({ name, email }) on the same servers, without mail of their own.
for (const other of seed.others ?? []) await api('accounts', { ...other, username: other.email, password: 'pass', ...servers })

// `ai`: Settings → AI on, with Anthropic as the provider, which ai-stub.mjs stands in for, a made-up key and `style`.
if (seed.ai) await api('ai', { on: true, provider: 'anthropic', url: DEMO_AI, key: 'sk-ant-demo-4f2a', style: seed.ai.style ?? '' }, 'PUT')

// `voice`: dictation through Whisper, which ai-stub.mjs stands in for, saying the seed's `phrases` in turn, in `languages`.
if (seed.voice) await api('voice', { on: true, engine: 'whisper', languages: seed.voice.languages ?? ['en', 'de'] }, 'PUT')

// `feeds`: feeds on, and each of these followed, as feeds.mjs serves them: { title, folder, items: [{ title, text or html,
// author, minutesAgo, seen, starred, later }] }, those `later` fetched as new after following it; `feedFolders`, folders
// of feeds with nothing in them yet.
if (seed.feeds?.length || seed.feedFolders?.length) {
  await api('settings', { feeds: true })
  for (const name of seed.feedFolders ?? []) await api('feeds/folders', { name })
  for (const [n, feed] of (seed.feeds ?? []).entries()) {
    const { id } = await api('feeds', { url: `${DEMO_FEEDS}/${n}/feed.xml` })
    if (feed.folder) await api(`feeds/${id}`, { folder: feed.folder }, 'PATCH')
    if (feed.items.some((i) => i.later)) await api('feeds/refresh', { id })
    const { messages } = await api(`messages?account=feeds&folder=${id}`, undefined, 'GET')
    for (const flag of ['seen', 'starred']) {
      const items = messages.filter((m) => feed.items.find((i) => i.title === m.subject)?.[flag]).map((m) => ({ accountId: 'feeds', folder: id, uid: m.uid }))
      if (items.length) await api('flag', { items, flag, value: true })
    }
  }
}

// Times in the seed are as the video is made: `day` days from today, at `at` (HH:MM) here, for `minutes`; or all day.
// `"midweek": true` counts the days of events and calendars' tasks from this week's Wednesday instead (the week as the
// calendar shows it, Sunday to Saturday), so a week view holds the days -3 to 3 whatever day it is filmed on.
function dayZero() {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + (seed.midweek ? 3 - now.getDay() : 0))
}
const pad = (n) => String(n).padStart(2, '0')
const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const dayOf = (date) => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
function when({ day = 0, at, minutes = 60, days = 1 }) {
  const today = dayZero()
  if (!at) return [`DTSTART;VALUE=DATE:${dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() + day))}`, `DTEND;VALUE=DATE:${dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() + day + days))}`]
  const [h, m] = at.split(':').map(Number)
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() + day, h, m)
  return [`DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(+start + minutes * 60_000))}`]
}
const escape = (text = '') => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
/** An event as iCalendar: { uid, summary, location, description, comment, rrule, transparent, attendees: [address], organizer, status } and its time. */
function vevent(e, method) {
  const lines = [`UID:${e.uid ?? crypto.randomUUID()}`, `DTSTAMP:${stamp(new Date())}`, ...when(e), `SUMMARY:${escape(e.summary)}`]
  if (e.location) lines.push(`LOCATION:${escape(e.location)}`)
  if (e.description) lines.push(`DESCRIPTION:${escape(e.description)}`)
  if (e.comment) lines.push(`COMMENT:${escape(e.comment)}`)
  if (e.rrule) lines.push(`RRULE:${e.rrule}`)
  if (e.transparent) lines.push('TRANSP:TRANSPARENT')
  if (e.status) lines.push(`STATUS:${e.status}`)
  if (e.organizer) lines.push(`ORGANIZER:mailto:${e.organizer}`)
  for (const a of e.attendees ?? []) lines.push(`ATTENDEE;PARTSTAT=${a.status ?? 'NEEDS-ACTION'}${a.name ? `;CN=${a.name}` : ''}:mailto:${a.address}`)
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch demo//EN', ...(method ? [`METHOD:${method}`] : []), 'BEGIN:VEVENT', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n'
}

/** A task as iCalendar: { summary, day, at, important, done, notes, rrule } as the events above have their time; no day, no DUE. */
function vtodo(t) {
  const today = dayZero()
  const lines = [`UID:${crypto.randomUUID()}`, `DTSTAMP:${stamp(new Date())}`, `CREATED:${stamp(new Date())}`, `SUMMARY:${escape(t.summary)}`]
  if (t.day !== undefined && !t.at) lines.push(`DUE;VALUE=DATE:${dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() + t.day))}`)
  if (t.at) {
    const [h, m] = t.at.split(':').map(Number)
    lines.push(`DUE:${stamp(new Date(today.getFullYear(), today.getMonth(), today.getDate() + (t.day ?? 0), h, m))}`)
  }
  if (t.important) lines.push('PRIORITY:1')
  // A rule repeats from a start, the day it is due, as Apple's Reminders writes one.
  if (t.rrule) lines.push(`RRULE:${t.rrule}`, lines.find((l) => l.startsWith('DUE')).replace(/^DUE/, 'DTSTART'))
  if (t.notes) lines.push(`DESCRIPTION:${escape(t.notes)}`)
  lines.push(t.done ? 'STATUS:COMPLETED' : 'STATUS:NEEDS-ACTION')
  if (t.done) lines.push(`COMPLETED:${stamp(new Date())}`)
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch demo//EN', 'BEGIN:VTODO', ...lines, 'END:VTODO', 'END:VCALENDAR'].join('\r\n') + '\r\n'
}

// Calendars go on Radicale, as another app would put them there: { name, color, events: [event] } each, or with
// `tasks: [task]` instead, a list of tasks (see vtodo).
if (seed.calendars?.length) {
  const auth = { authorization: `Basic ${Buffer.from(`${email}:pass`).toString('base64')}` }
  for (const [i, calendar] of seed.calendars.entries()) {
    const path = new URL(`/${encodeURIComponent(email)}/calendar-${i}/`, DEMO_CALDAV)
    const body = `<?xml version="1.0"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:set><d:prop>
      <d:displayname>${calendar.name}</d:displayname><a:calendar-color>${calendar.color ?? '#1BADF8'}FF</a:calendar-color>
      <c:supported-calendar-component-set><c:comp name="${calendar.tasks ? 'VTODO' : 'VEVENT'}"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`
    for (let tries = 0; ; tries++) {
      const made = await fetch(path, { method: 'MKCALENDAR', headers: { ...auth, 'content-type': 'application/xml' }, body }).catch(() => null)
      if (made?.status === 201) break
      if (tries > 40) throw new Error(`Radicale did not make ${calendar.name}: ${made?.status}`)
      await new Promise((r) => setTimeout(r, 500))
    }
    for (const event of calendar.events ?? []) {
      const put = await fetch(new URL(`${crypto.randomUUID()}.ics`, path), { method: 'PUT', headers: { ...auth, 'content-type': 'text/calendar' }, body: vevent(event) })
      if (!put.ok) throw new Error(`Radicale refused ${event.summary}: ${put.status}`)
    }
    for (const task of calendar.tasks ?? []) {
      const put = await fetch(new URL(`${crypto.randomUUID()}.ics`, path), { method: 'PUT', headers: { ...auth, 'content-type': 'text/calendar' }, body: vtodo(task) })
      if (!put.ok) throw new Error(`Radicale refused ${task.summary}: ${put.status}`)
    }
  }
  await api(`accounts/${account.id}/calendar`, { url: DEMO_CALDAV })
}

// `addressBook`: contacts on Radicale, in an address book of the account's, as a phone would keep them there; Dispatch
// doesn't read it until the driver adds it, or `addressBookAdded` adds it at once. Each { name, email, organization,
// title, emails, groups }: `emails` their other addresses, `groups` the names of the groups they are in, kept as Apple's
// Contacts keeps them.
if (seed.addressBook?.length) {
  const auth = { authorization: `Basic ${Buffer.from(`${email}:pass`).toString('base64')}` }
  const path = new URL(`/${encodeURIComponent(email)}/contacts/`, DEMO_CALDAV)
  const body = `<?xml version="1.0"?><d:mkcol xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav"><d:set><d:prop>
    <d:resourcetype><d:collection/><c:addressbook/></d:resourcetype><d:displayname>Contacts</d:displayname></d:prop></d:set></d:mkcol>`
  for (let tries = 0; ; tries++) {
    const made = await fetch(path, { method: 'MKCOL', headers: { ...auth, 'content-type': 'application/xml' }, body }).catch(() => null)
    if (made?.status === 201) break
    if (tries > 40) throw new Error(`Radicale did not make the address book: ${made?.status}`)
    await new Promise((r) => setTimeout(r, 500))
  }
  const members = new Map()
  const putCard = async (name, lines) => {
    const put = await fetch(new URL(`${crypto.randomUUID()}.vcf`, path), { method: 'PUT', headers: { ...auth, 'content-type': 'text/vcard' }, body: [...lines, 'END:VCARD'].join('\r\n') + '\r\n' })
    if (!put.ok) throw new Error(`Radicale refused ${name}: ${put.status}`)
  }
  for (const c of seed.addressBook) {
    const uid = crypto.randomUUID()
    const [given, ...rest] = c.name.split(' ')
    const card = ['BEGIN:VCARD', 'VERSION:3.0', `UID:${uid}`, `FN:${c.name}`, `N:${rest.join(' ')};${given};;;`, ...[c.email, ...(c.emails ?? [])].map((e) => `EMAIL;TYPE=INTERNET:${e}`)]
    if (c.organization) card.push(`ORG:${escape(c.organization)}`)
    if (c.title) card.push(`TITLE:${escape(c.title)}`)
    await putCard(c.name, card)
    for (const group of c.groups ?? []) members.set(group, [...(members.get(group) ?? []), uid])
  }
  for (const [group, uids] of members)
    await putCard(group, ['BEGIN:VCARD', 'VERSION:3.0', `UID:${crypto.randomUUID()}`, `FN:${escape(group)}`, `N:${escape(group)};;;;`, 'X-ADDRESSBOOKSERVER-KIND:group', ...uids.map((u) => `X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:${u}`)])
  if (seed.addressBookAdded) await api('address-books', { kind: 'carddav', url: DEMO_CALDAV, account: account.id })
}

// `directory`: colleagues in OpenLDAP (test/ldap), under ou=people,dc=example,dc=com: { name, email, title, department }.
if (seed.directory?.length) {
  const client = new Client({ url: DEMO_LDAP })
  for (let tries = 0; ; tries++) {
    try {
      await client.bind('cn=admin,dc=example,dc=com', 'secret')
      break
    } catch (e) {
      if (tries > 40) throw e
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  for (const p of seed.directory) {
    const uid = p.email.split('@')[0]
    const [given, ...rest] = p.name.split(' ')
    await client.add(`uid=${uid},ou=people,dc=example,dc=com`, {
      objectClass: ['inetOrgPerson'],
      uid,
      cn: p.name,
      givenName: given,
      sn: rest.join(' ') || given,
      mail: p.email,
      o: p.organization ?? 'Example GmbH',
      ...(p.title && { title: p.title }),
      ...(p.department && { ou: p.department }),
    })
  }
  await client.unbind()
}

// `tasks`: tasks on this Mac, as Dispatch makes them: { title, day, important, notes }.
for (const task of seed.tasks ?? []) {
  const today = new Date()
  const at = task.day === undefined ? null : new Date(today.getFullYear(), today.getMonth(), today.getDate() + task.day)
  await api('tasks', { list: 'local', title: task.title, notes: task.notes ?? '', important: Boolean(task.important), due: at && `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` })
}

// Each mailbox a message goes to, by address: the account's, or with `account` one of the `others`.
const clients = {}
async function clientOf(address) {
  if (!clients[address]) {
    clients[address] = new ImapFlow({ ...servers.imap, secure: false, doSTARTTLS: false, auth: { user: address, pass: 'pass' }, logger: false })
    await clients[address].connect()
  }
  return clients[address]
}
// A message may also give `zone`, the sender's offset from UTC its Date header says ("-0400"; else this Mac's), `account` (the address of one of the `others`, whose mail it is), `folder` (Sent, say), `to`, `cc`, more `headers`, `html` and `calendar` (an iCalendar text) or
// `invite` (an event as the calendars above have them, sent as an invitation) as parts beside its text, `attachments`
// (each a `filename`, its `type` and its `text` or `base64`), `messageId` (its own, for a later message to name, as a bounce does), `draft` (flagged as one), `images` (each a `cid`, its `type` and its `base64` or `text`: parts of the HTML's own), `seen` and `starred`, and an `id` that a later message's `replyTo` names to join
// its conversation; or in place of its text, `mime`: its content as it goes, headers that say what it is and its body, as
// for mail signed or encrypted.
/** A Date header for `date` as a clock at `zone` ("-0400") gives it, by default this Mac's. */
function dateHeader(date, zone) {
  const minutes = zone ? (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3))) : -date.getTimezoneOffset()
  const there = new Date(+date + minutes * 60_000).toUTCString().replace(' GMT', '')
  const sign = minutes < 0 ? '-' : '+'
  return `${there} ${sign}${pad(Math.floor(Math.abs(minutes) / 60))}${pad(Math.abs(minutes) % 60)}`
}

const ids = {}
const made = new Set()
for (const m of seed.messages ?? []) {
  const sent = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000)
  const date = dateHeader(sent, m.zone)
  const id = m.messageId ?? `<${crypto.randomUUID()}@test.local>`
  const thread = m.replyTo ? ids[m.replyTo] : []
  if (m.id) ids[m.id] = [...thread, id]
  const to = m.account ? seed.others.find((o) => o.email === m.account) : { name, email }
  const headers = [`From: ${m.from}`, `To: ${m.to ?? `${to.name} <${to.email}>`}`, `Subject: ${m.subject}`, `Date: ${date}`, `Message-ID: ${id}`, 'MIME-Version: 1.0']
  if (m.cc) headers.push(`Cc: ${m.cc}`)
  if (m.replyTo) headers.push(`In-Reply-To: ${thread.at(-1)}`, `References: ${thread.join(' ')}`)
  headers.push(...(m.headers ?? []))
  const crlf = (text = '') => text.replace(/\r?\n/g, '\r\n')
  const parts = [['text/plain; charset=utf-8', m.text]]
  // `{web}` in HTML is the stand-in for the web's images (feeds.mjs).
  if (m.html) parts.push(['text/html; charset=utf-8', m.html.replaceAll('{web}', `${DEMO_FEEDS}/web`)])
  if (m.calendar) parts.push(['text/calendar; charset=utf-8; method=REQUEST', m.calendar])
  // An invite's `method` is REQUEST unless it says, such as COUNTER for a guest proposing another time.
  if (m.invite) {
    const method = m.invite.method ?? 'REQUEST'
    parts.push([`text/calendar; charset=utf-8; method=${method}`, vevent({ organizer: m.from.match(/<(.*)>/)?.[1], attendees: [{ address: email }], ...m.invite }, method)])
  }
  // `images` (each a `cid`, its `type` and its `base64` or `text`) are parts of the HTML's own, as multipart/related carries them.
  if (m.images && m.html) {
    const related = ['--related', 'Content-Type: text/html; charset=utf-8', '', m.html]
    for (const image of m.images) related.push('--related', `Content-Type: ${image.type}`, `Content-ID: <${image.cid}>`, 'Content-Transfer-Encoding: base64', '', (image.base64 ?? Buffer.from(image.text).toString('base64')))
    parts.pop()
    parts.push(['multipart/related; boundary="related"', [...related, '--related--'].join('\n')])
  }
  const alternative =
    parts.length === 1
      ? [`Content-Type: ${parts[0][0]}`, '', crlf(m.text), '']
      : ['Content-Type: multipart/alternative; boundary="seed"', '', ...parts.flatMap(([type, text]) => ['--seed', `Content-Type: ${type}`, '', crlf(text)]), '--seed--', '']
  const files = (m.attachments ?? []).flatMap((a) => [
    '--files',
    `Content-Type: ${a.type ?? 'application/octet-stream'}; name="${a.filename}"`,
    `Content-Disposition: attachment; filename="${a.filename}"`,
    'Content-Transfer-Encoding: base64',
    '',
    a.base64 ?? Buffer.from(a.text ?? '').toString('base64'),
  ])
  const body = m.mime ? [m.mime] : files.length ? ['Content-Type: multipart/mixed; boundary="files"', '', '--files', ...alternative, ...files, '--files--', ''] : alternative
  const flags = [...(m.seen || m.folder ? ['\\Seen'] : []), ...(m.draft ? ['\\Draft'] : []), ...(m.starred ? ['\\Flagged'] : []), ...(m.answered ? ['\\Answered'] : [])]
  // A folder of the account's own is made the first time mail goes in it.
  const client = await clientOf(m.account ?? email)
  const place = `${m.account ?? email} ${m.folder}`
  if (m.folder && !made.has(place)) (made.add(place), await client.mailboxCreate(m.folder).catch(() => {}))
  await client.append(m.folder ?? 'INBOX', [...headers, ...body].join('\r\n'), flags, sent)
}
for (const client of Object.values(clients)) await client.logout()
// `welcome`: the mail stays on the servers, but Dispatch forgets the account, so the video starts as a first run does and
// the driver adds it again, with the servers' ports from `demo.servers`.
if (seed.welcome) await api(`accounts/${account.id}`, undefined, 'DELETE')
console.log(`Seeded ${email} with ${seed.messages?.length ?? 0} message(s), ${seed.calendars?.length ?? 0} calendar(s) and ${seed.feeds?.length ?? 0} feed(s)${seed.welcome ? ', then took the account out of Dispatch' : ''}.`)
