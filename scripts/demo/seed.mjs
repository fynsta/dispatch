// Adds a test account to the demo backend and puts mail in its inbox, and events in its calendars, for scripts/demo/run.sh.
// What goes in is the default below, or DEMO_SEED, a JSON file of the same shape beside the driver (<driver>.seed.json).
import { Client } from 'ldapts'
import { readFileSync } from 'node:fs'
import { dateHeader, rawMessage } from '../../test/fake-imap.ts'
import { addDays, dayKey } from '../../server/text/dates.ts'
import { stamp } from '../../server/calendar/ical.ts'
import { api, contentOf, dayZero, escape, imapAs, retry, seedSettings, vevent, when } from './seeding.mjs'

const { DEMO_IMAP, DEMO_SMTP, DEMO_DAV, DEMO_LDAP, DEMO_FEEDS, DEMO_SEED } = process.env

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

const { name, email } = seed.account
const servers = { imap: { host: 'localhost', port: Number(DEMO_IMAP) }, smtp: { host: 'localhost', port: Number(DEMO_SMTP) } }

// `shared`: folders other users share with the account, { owner, folder, rights, messages }: the owner's `folder` (INBOX
// for their inbox) holding `messages` ({ from, subject, text, minutesAgo, seen }), shared with RFC 4314's `rights` (`lrs`
// to read it only). Done first, as Dovecot learns what is shared with a user only as a connection begins.
for (const share of seed.shared ?? []) {
  const owner = await retry(() => imapAs(share.owner))
  if (share.folder !== 'INBOX') await owner.mailboxCreate(share.folder).catch(() => {})
  for (const m of share.messages ?? []) {
    const sent = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000)
    await owner.append(share.folder, rawMessage({ from: m.from, to: share.owner, subject: m.subject, date: sent, messageId: `<${crypto.randomUUID()}@test.local>`, ...contentOf({ text: m.text }) }), m.seen ? ['\\Seen'] : [], sent)
  }
  // As ImapFlow's own commands do, the answer is let go, or no other command would go.
  ;(await owner.exec('SETACL', [{ type: 'STRING', value: share.folder }, { type: 'STRING', value: email }, { type: 'STRING', value: share.rights }])).next()
  await owner.logout()
}

// Docker takes a few seconds to start the servers.
const account = await retry(() => api('accounts', { name, email, username: email, password: 'pass', ...servers }))
if (seed.signature) await api('settings', { signatures: { [account.id]: seed.signature } })
// `identities`: more addresses ({ name, email }) the account sends from, as Settings → Identities adds them.
if (seed.identities) await api('settings', { identities: { [account.id]: seed.identities } })

// `others`: more accounts ({ name, email }) on the same servers, without mail of their own.
for (const other of seed.others ?? []) await api('accounts', { ...other, username: other.email, password: 'pass', ...servers })

await seedSettings(seed)

// Times in the seed are as the video is made: `day` days from its day zero (seeding.mjs), at `at` (HH:MM) here, for
// `minutes`; or all day.
const zero = dayZero(seed)

/** A task as iCalendar: { summary, day, at, important, done, notes, rrule } as events have their time; no day, no DUE. */
function vtodo(t) {
  const lines = [`UID:${crypto.randomUUID()}`, `DTSTAMP:${stamp(new Date())}`, `CREATED:${stamp(new Date())}`, `SUMMARY:${escape(t.summary)}`]
  if (t.day !== undefined || t.at) lines.push(when(t, zero)[0].replace(/^DTSTART/, 'DUE'))
  if (t.important) lines.push('PRIORITY:1')
  // A rule repeats from a start, the day it is due, as Apple's Reminders writes one.
  if (t.rrule) lines.push(`RRULE:${t.rrule}`, lines.find((l) => l.startsWith('DUE')).replace(/^DUE/, 'DTSTART'))
  if (t.notes) lines.push(`DESCRIPTION:${escape(t.notes)}`)
  lines.push(t.done ? 'STATUS:COMPLETED' : 'STATUS:NEEDS-ACTION')
  if (t.done) lines.push(`COMPLETED:${stamp(new Date())}`)
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch demo//EN', 'BEGIN:VTODO', ...lines, 'END:VTODO', 'END:VCALENDAR'].join('\r\n') + '\r\n'
}

const auth = { authorization: `Basic ${Buffer.from(`${email}:pass`).toString('base64')}` }
/** Makes a calendar or address book on Radicale, which may still be starting. */
const makeCollection = (path, method, body, what) =>
  retry(
    async () => {
      const made = await fetch(path, { method, headers: { ...auth, 'content-type': 'application/xml' }, body }).catch(() => null)
      if (made?.status !== 201) throw new Error(`Radicale did not make ${what}: ${made?.status}`)
    },
    { wait: 500 },
  )

// Calendars go on Radicale, as another app would put them there: { name, color, events: [event] } each, or with
// `tasks: [task]` instead, a list of tasks (see vtodo).
if (seed.calendars?.length) {
  for (const [i, calendar] of seed.calendars.entries()) {
    const path = new URL(`/${encodeURIComponent(email)}/calendar-${i}/`, DEMO_DAV)
    const body = `<?xml version="1.0"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:set><d:prop>
      <d:displayname>${calendar.name}</d:displayname><a:calendar-color>${calendar.color ?? '#1BADF8'}FF</a:calendar-color>
      <c:supported-calendar-component-set><c:comp name="${calendar.tasks ? 'VTODO' : 'VEVENT'}"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`
    await makeCollection(path, 'MKCALENDAR', body, calendar.name)
    for (const event of calendar.events ?? []) {
      const put = await fetch(new URL(`${crypto.randomUUID()}.ics`, path), { method: 'PUT', headers: { ...auth, 'content-type': 'text/calendar' }, body: vevent(event, zero) })
      if (!put.ok) throw new Error(`Radicale refused ${event.summary}: ${put.status}`)
    }
    for (const task of calendar.tasks ?? []) {
      const put = await fetch(new URL(`${crypto.randomUUID()}.ics`, path), { method: 'PUT', headers: { ...auth, 'content-type': 'text/calendar' }, body: vtodo(task) })
      if (!put.ok) throw new Error(`Radicale refused ${task.summary}: ${put.status}`)
    }
  }
  await api(`accounts/${account.id}/calendar`, { url: DEMO_DAV })
}

// `addressBook`: contacts on Radicale, in an address book of the account's, as a phone would keep them there; Dispatch
// doesn't read it until the driver adds it, or `addressBookAdded` adds it at once. Each { name, email, organization,
// title, emails, phones, note, groups }: `emails` their other addresses, `phones` their mobile numbers, `groups` the names of the groups they are in, kept as Apple's
// Contacts keeps them.
if (seed.addressBook?.length) {
  const path = new URL(`/${encodeURIComponent(email)}/contacts/`, DEMO_DAV)
  const body = `<?xml version="1.0"?><d:mkcol xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav"><d:set><d:prop>
    <d:resourcetype><d:collection/><c:addressbook/></d:resourcetype><d:displayname>Contacts</d:displayname></d:prop></d:set></d:mkcol>`
  await makeCollection(path, 'MKCOL', body, 'the address book')
  const members = new Map()
  const putCard = async (name, lines) => {
    const put = await fetch(new URL(`${crypto.randomUUID()}.vcf`, path), { method: 'PUT', headers: { ...auth, 'content-type': 'text/vcard' }, body: [...lines, 'END:VCARD'].join('\r\n') + '\r\n' })
    if (!put.ok) throw new Error(`Radicale refused ${name}: ${put.status}`)
  }
  for (const c of seed.addressBook) {
    const uid = crypto.randomUUID()
    const [given, ...rest] = c.name.split(' ')
    const card = ['BEGIN:VCARD', 'VERSION:3.0', `UID:${uid}`, `FN:${c.name}`, `N:${rest.join(' ')};${given};;;`, ...[c.email, ...(c.emails ?? [])].filter(Boolean).map((e) => `EMAIL;TYPE=INTERNET:${e}`)]
    if (c.organization) card.push(`ORG:${escape(c.organization)}`)
    if (c.title) card.push(`TITLE:${escape(c.title)}`)
    for (const phone of c.phones ?? []) card.push(`TEL;TYPE=CELL:${phone}`)
    if (c.note) card.push(`NOTE:${escape(c.note)}`)
    await putCard(c.name, card)
    for (const group of c.groups ?? []) members.set(group, [...(members.get(group) ?? []), uid])
  }
  for (const [group, uids] of members)
    await putCard(group, ['BEGIN:VCARD', 'VERSION:3.0', `UID:${crypto.randomUUID()}`, `FN:${escape(group)}`, `N:${escape(group)};;;;`, 'X-ADDRESSBOOKSERVER-KIND:group', ...uids.map((u) => `X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:${u}`)])
  if (seed.addressBookAdded) await api('address-books', { kind: 'carddav', url: DEMO_DAV, account: account.id })
}

// `directory`: colleagues in OpenLDAP (test/ldap), under ou=people,dc=example,dc=com: { name, email, title, department }.
if (seed.directory?.length) {
  const client = new Client({ url: DEMO_LDAP })
  await retry(() => client.bind('cn=admin,dc=example,dc=com', 'secret'), { wait: 500 })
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
  const due = task.day === undefined ? null : dayKey(addDays(new Date(), task.day))
  await api('tasks', { list: 'local', title: task.title, notes: task.notes ?? '', important: Boolean(task.important), due })
}

// Each mailbox a message goes to, by address: the account's, or with `account` one of the `others`.
const clients = {}
const clientOf = async (address) => (clients[address] ??= await imapAs(address))
/** A `mime` message's content as rawMessage takes it: its own Content-Type and more, a blank line, and its body. */
function mimeOf(entity, headers) {
  const blank = entity.search(/\r?\n\r?\n/)
  return { contentType: null, headers: [...headers, ...entity.slice(0, blank).split(/\r?\n/)], body: entity.slice(blank).replace(/^\r?\n\r?\n/, '') }
}
// A message may also give `zone`, the sender's offset from UTC its Date header says ("-0400"; else this Mac's), `account` (the address of one of the `others`, whose mail it is), `folder` (Sent, say), `to`, `cc`, more `headers`, `html` and `calendar` (an iCalendar text) or
// `invite` (an event as the calendars above have them, sent as an invitation) as parts beside its text, `attachments`
// (each a `filename`, its `type` and its `text` or `base64`), `messageId` (its own, for a later message to name, as a bounce does), `draft` (flagged as one), `images` (each a `cid`, its `type` and its `base64` or `text`: parts of the HTML's own), `seen` and `starred`, and an `id` that a later message's `replyTo` names to join
// its conversation; or in place of its text, `mime`: its content as it goes, headers that say what it is and its body, as
// for mail signed or encrypted.

const ids = {}
const made = new Set()
for (const m of seed.messages ?? []) {
  const sent = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000)
  const date = dateHeader(sent, m.zone)
  const id = m.messageId ?? `<${crypto.randomUUID()}@test.local>`
  const thread = m.replyTo ? ids[m.replyTo] : []
  if (m.id) ids[m.id] = [...thread, id]
  const to = m.account ? seed.others.find((o) => o.email === m.account) : { name, email }
  const fields = { from: m.from, to: m.to ?? `${to.name} <${to.email}>`, cc: m.cc, subject: m.subject, date, messageId: id, ...(m.replyTo && { inReplyTo: thread.at(-1), references: thread.join(' ') }), headers: m.headers ?? [] }
  // An invite's `method` is REQUEST unless it says, such as COUNTER for a guest proposing another time.
  const method = m.invite?.method ?? 'REQUEST'
  const calendar = m.invite ? vevent({ organizer: m.from.match(/<(.*)>/)?.[1], attendees: [{ address: email }], ...m.invite }, zero, method) : m.calendar
  // `{web}` in HTML is the stand-in for the web's images (feeds.mjs).
  const html = m.html?.replaceAll('{web}', `${DEMO_FEEDS}/web`)
  const content = m.mime ? mimeOf(m.mime, fields.headers) : contentOf({ ...m, html, calendar: calendar && { method, text: calendar } })
  const flags = [...(m.seen || m.folder ? ['\\Seen'] : []), ...(m.draft ? ['\\Draft'] : []), ...(m.starred ? ['\\Flagged'] : []), ...(m.answered ? ['\\Answered'] : [])]
  // A folder of the account's own is made the first time mail goes in it.
  const client = await clientOf(m.account ?? email)
  const place = `${m.account ?? email} ${m.folder}`
  if (m.folder && !made.has(place)) (made.add(place), await client.mailboxCreate(m.folder).catch(() => {}))
  await client.append(m.folder ?? 'INBOX', rawMessage({ ...fields, ...content }), flags, sent)
}
for (const client of Object.values(clients)) await client.logout()
// `welcome`: the mail stays on the servers, but Dispatch forgets the account, so the video starts as a first run does and
// the driver adds it again, with the servers' ports from `demo.servers`.
if (seed.welcome) await api(`accounts/${account.id}`, undefined, 'DELETE')
console.log(`Seeded ${email} with ${seed.messages?.length ?? 0} message(s), ${seed.calendars?.length ?? 0} calendar(s) and ${seed.feeds?.length ?? 0} feed(s)${seed.welcome ? ', then took the account out of Dispatch' : ''}.`)
