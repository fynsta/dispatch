import { Client } from 'ldapts'
import { readFileSync } from 'node:fs'
import { dateHeader, rawMessage } from '../../test/fake-imap.ts'
import { newTodo } from '../../server/tasks/todos.ts'
import { withContact, withMember, writeCard, writeGroup } from '../../server/contacts/vcard.ts'
import { givenAndFamily } from '../../server/text/addresses.ts'
import { noDetails } from '../../server/contacts/details.ts'
import { api, calendarOf, contentOf, dayZero, DOVECOT, dueOf, flagsOf, retry, seedSettings, vevent } from './seeding.mjs'
import { imapAs } from '../../test/mail-servers.ts'

const { DEMO_IMAP, DEMO_SMTP, DEMO_DAV, DEMO_LDAP, DEMO_SEED } = process.env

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

// Dovecot learns what is shared with a user only as a connection begins.
for (const share of seed.shared ?? []) {
  const owner = await retry(() => imapAs(share.owner, DOVECOT))
  if (share.folder !== 'INBOX') await owner.mailboxCreate(share.folder).catch(() => {})
  for (const m of share.messages ?? []) {
    const sent = new Date(Date.now() - (m.minutesAgo ?? 0) * 60_000)
    await owner.append(share.folder, rawMessage({ from: m.from, to: share.owner, subject: m.subject, date: sent, messageId: `<${crypto.randomUUID()}@test.local>`, ...contentOf({ text: m.text }) }), m.seen ? ['\\Seen'] : [], sent)
  }
  ;(await owner.exec('SETACL', [{ type: 'STRING', value: share.folder }, { type: 'STRING', value: email }, { type: 'STRING', value: share.rights }])).next()
  await owner.logout()
}

const account = await retry(() => api('accounts', { name, email, username: email, password: 'pass', ...servers }))
if (seed.signature) await api('settings', { signatures: { [account.id]: seed.signature } })
if (seed.identities) await api('settings', { identities: { [account.id]: seed.identities } })

for (const other of seed.others ?? []) await api('accounts', { ...other, username: other.email, password: 'pass', ...servers })

await seedSettings(seed)

const zero = dayZero(seed)

const vtodo = (t) =>
  newTodo({ title: t.summary, notes: t.notes ?? '', due: dueOf(t.day ?? (t.at ? 0 : null), t.at), important: Boolean(t.important), repeat: t.rrule ?? null, done: Boolean(t.done) }).ics

const auth = { authorization: `Basic ${Buffer.from(`${email}:pass`).toString('base64')}` }
const makeCollection = (path, method, body, what) =>
  retry(
    async () => {
      const made = await fetch(path, { method, headers: { ...auth, 'content-type': 'application/xml' }, body }).catch(() => null)
      if (made?.status !== 201) throw new Error(`Radicale did not make ${what}: ${made?.status}`)
    },
    { wait: 500 },
  )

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

if (seed.addressBook?.length) {
  const path = new URL(`/${encodeURIComponent(email)}/contacts/`, DEMO_DAV)
  const body = `<?xml version="1.0"?><d:mkcol xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav"><d:set><d:prop>
    <d:resourcetype><d:collection/><c:addressbook/></d:resourcetype><d:displayname>Contacts</d:displayname></d:prop></d:set></d:mkcol>`
  await makeCollection(path, 'MKCOL', body, 'the address book')
  const members = new Map()
  const putCard = async (name, body) => {
    const put = await fetch(new URL(`${crypto.randomUUID()}.vcf`, path), { method: 'PUT', headers: { ...auth, 'content-type': 'text/vcard' }, body })
    if (!put.ok) throw new Error(`Radicale refused ${name}: ${put.status}`)
  }
  for (const c of seed.addressBook) {
    const uid = crypto.randomUUID()
    const details = { ...noDetails(), phones: (c.phones ?? []).map((value) => ({ kind: 'mobile', value })), notes: c.note ?? '' }
    const addresses = [c.email, ...(c.emails ?? [])].filter(Boolean)
    await putCard(c.name, withContact(writeCard({ uid, name: c.name, address: addresses[0] ?? '' }), { name: c.name, organization: c.organization, title: c.title, addresses, details }))
    for (const group of c.groups ?? []) members.set(group, [...(members.get(group) ?? []), uid])
  }
  for (const [group, uids] of members) await putCard(group, uids.reduce((card, uid) => withMember(card, { add: `urn:uuid:${uid}` }), writeGroup({ name: group })))
  if (seed.addressBookAdded) await api('address-books', { kind: 'carddav', url: DEMO_DAV, account: account.id })
}

if (seed.directory?.length) {
  const client = new Client({ url: DEMO_LDAP })
  await retry(() => client.bind('cn=admin,dc=example,dc=com', 'secret'), { wait: 500 })
  for (const p of seed.directory) {
    const uid = p.email.split('@')[0]
    const { given, family } = givenAndFamily(p.name)
    await client.add(`uid=${uid},ou=people,dc=example,dc=com`, {
      objectClass: ['inetOrgPerson'],
      uid,
      cn: p.name,
      givenName: given,
      sn: family || given,
      mail: p.email,
      o: p.organization ?? 'Example GmbH',
      ...(p.title && { title: p.title }),
      ...(p.department && { ou: p.department }),
    })
  }
  await client.unbind()
}

for (const task of seed.tasks ?? []) {
  await api('tasks', { list: 'local', title: task.title, notes: task.notes ?? '', important: Boolean(task.important), due: dueOf(task.day) })
}

const clients = {}
const clientOf = async (address) => (clients[address] ??= await imapAs(address, DOVECOT))
function mimeOf(entity, headers) {
  const blank = entity.search(/\r?\n\r?\n/)
  return { contentType: null, headers: [...headers, ...entity.slice(0, blank).split(/\r?\n/)], body: entity.slice(blank).replace(/^\r?\n\r?\n/, '') }
}

async function syncEveryFolder() {
  for (const { id } of await api('accounts', undefined, 'GET')) await api('refresh', { accountId: id })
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
  const fields = { from: m.from, to: m.to ?? `${to.name} <${to.email}>`, cc: m.cc, subject: m.subject, date, messageId: id, ...(m.replyTo && { inReplyTo: thread.at(-1), references: thread.join(' ') }), headers: m.headers ?? [] }
  const html = m.html?.replaceAll('{web}', 'http://feeds.test/web')
  const content = m.mime ? mimeOf(m.mime, fields.headers) : contentOf({ ...m, html, calendar: calendarOf(m, to, zero) })
  const client = await clientOf(m.account ?? email)
  const place = `${m.account ?? email} ${m.folder}`
  if (m.folder && !made.has(place)) (made.add(place), await client.mailboxCreate(m.folder).catch(() => {}))
  await client.append(m.folder ?? 'INBOX', rawMessage({ ...fields, ...content }), flagsOf(m), sent)
}
for (const client of Object.values(clients)) await client.logout()
if (made.size) await syncEveryFolder()
if (seed.welcome) await api(`accounts/${account.id}`, undefined, 'DELETE')
console.log(`Seeded ${email} with ${seed.messages?.length ?? 0} message(s), ${seed.calendars?.length ?? 0} calendar(s) and ${seed.feeds?.length ?? 0} feed(s)${seed.welcome ? ', then took the account out of Dispatch' : ''}.`)
