// Google's and Microsoft's sign-in and APIs as the demo backend (backend.mjs) gets them: answered in this process, in place
// of fetch, so nothing leaves this Mac. Each account has the scopes signing in gives it (the PERMISSIONS asked for at
// sign-in) and those the seed's `allowed` names; signing in again adds what it asked for, once the driver clicks Allow on
// the consent screen that `consent()` in helpers.js draws from `pending`. Contacts are the seed's, and Save to contacts adds
// to them, which `created` lists for run.sh to print.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { documentOf } from '../../../server/mail/doclinks.ts'
import { PERMISSIONS } from '../../../server/accounts/oauth.ts'
import { instantOf } from '../../../server/calendar/ical.ts'
import { fakeTasks } from '../../../test/fake-tasks.ts'

const GMAIL_SCOPE = 'https://mail.google.com/'
const GOOGLE_CONTACTS = 'https://www.googleapis.com/auth/contacts'
const GOOGLE_READ_CONTACTS = ['https://www.googleapis.com/auth/contacts.readonly', GOOGLE_CONTACTS]
const GRAPH_READ_CONTACTS = ['https://graph.microsoft.com/Contacts.Read', 'https://graph.microsoft.com/Contacts.ReadWrite']
const GRAPH_WRITE_CONTACTS = 'https://graph.microsoft.com/Contacts.ReadWrite'
const GOOGLE_TASKS = 'https://www.googleapis.com/auth/tasks'
const GOOGLE_FREE_BUSY = 'https://www.googleapis.com/auth/calendar.events.freebusy'
const GRAPH_TASKS = 'https://graph.microsoft.com/Tasks.ReadWrite'
const DRIVE = 'https://www.googleapis.com/auth/drive.metadata.readonly'
const GRAPH_FILES = 'https://graph.microsoft.com/Files.Read.All'
const DRIVE_UPLOADS = 'https://www.googleapis.com/auth/drive.file'
const GRAPH_UPLOADS = 'https://graph.microsoft.com/Files.ReadWrite'
// What Microsoft asks for with every token, which needs no consent of its own here.
const BASIC = new Set(['openid', 'email', 'profile', 'offline_access', 'https://outlook.office.com/IMAP.AccessAsUser.All'])

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const scopeShort = (status) => answer({ error: { code: status, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }, status)
const idToken = (email) => ['e30', Buffer.from(JSON.stringify({ email, name: '' })).toString('base64url'), 'demo'].join('.')

/**
 * The providers for `accounts` ({ kind, name, email } each), with `contacts` (by account address: { saved, other }, each a
 * list of { name, email, organization }, a saved one with the names of the Google `groups` (labels) it is in), `allowed`
 * (by account address: PERMISSIONS ids granted besides sign-in's and calendars, which every account has) and `denied` (by
 * account address: those of these it didn't allow).
 * `taskLists` (by account address: lists as test/fake-tasks.ts takes them, Google's or Microsoft's by the account's kind)
 * and `threads` (Gmail thread ID → the Message-ID of its last message) give Google Tasks and To Do theirs. `files` (by
 * account address: [{ link, name, shared }]) are the documents its Drive or OneDrive has, which their links are named by;
 * `shared` lists who may open one, the addresses or 'anyone', and without it Dispatch isn't told. Files put in a Drive or
 * OneDrive to go as links land in `uploaded`, by account address.
 * `gmailMail` is the Gmail host's mail for its API: `threadOf(messageId)` and `sent(raw, threadId)`, which files what the
 * API sends as Gmail would. `meetings` (by Message-ID: { type, subject, day, at, minutes, location }) are what Exchange
 * says of a Microsoft account's meeting messages: `type` is Graph's meetingMessageType, such as 'meetingCancelled'; a
 * request links to the event of the account's `calendars` at its time.
 * `busy` (by address: [{ day, at, minutes }]) is when other people are busy, as Google's freeBusy and Graph's getSchedule
 * tell it; whoever it leaves out, neither shows.
 * `groups` (by account address: [{ name, address, subclass }]) are the groups and distribution lists Graph's /me/people
 * has for a Microsoft account once it allows People.Read; `subclass` is Graph's, 'UnifiedGroup' or 'PublicDistributionList'.
 * `shared` are Microsoft shared mailboxes ({ email, members, send }), whose folders Graph lists and which it sends from for their
 * members once they allow shared mailboxes, as `send` lets them (true, Send As; 'behalf', only on its behalf; false, neither);
 * `outlookMail.sent(from, raw)` files what Graph sends in the Sent Items of the
 * mailbox it went from.
 * Returns { fetch, openExternal, listen, created }: fetch answers the providers' hosts and hands the rest to `realFetch`.
 */
export function providers({ groups = {}, shared = [], outlookMail, accounts, contacts = {}, allowed = {}, denied = {}, labels = [], taskLists = {}, threads = {}, calendars = {}, busy = {}, vacation = {}, signatures = {}, files = {}, meetings = {}, welcome = false, gmailMail, realFetch }) {
  const byEmail = new Map(accounts.map((a) => [a.email, a]))
  const granted = new Map(
    accounts.map((a) => {
      // With `welcome`, nothing is granted until the consent screen allows it, mail too.
      const given = PERMISSIONS[a.kind].filter((p) => (p.atSignIn || p.id === 'calendars') && !denied[a.email]?.includes(p.id)).map((p) => p.id)
      const ids = new Set(welcome ? [] : [...given, ...(allowed[a.email] ?? [])])
      return [a.email, new Set([...(a.kind === 'google' && !welcome ? [GMAIL_SCOPE] : []), ...PERMISSIONS[a.kind].filter((p) => ids.has(p.id)).flatMap((p) => p.scopes)])]
    }),
  )
  const book = new Map(accounts.map((a) => [a.email, { saved: [...(contacts[a.email]?.saved ?? [])], other: [...(contacts[a.email]?.other ?? [])] }]))
  const created = []
  const uploaded = []
  const folders = new Map() // address → Drive's ID of the Dispatch folder Dispatch made
  const uploading = new Map() // upload address → { email, name, kind }
  const pending = []
  const tasks = fakeTasks()
  for (const [thread, messageId] of Object.entries(threads)) tasks.threads.set(thread, messageId)
  for (const [email, lists] of Object.entries(taskLists)) for (const list of lists) byEmail.get(email)?.kind === 'microsoft' ? tasks.addMicrosoft(email, list) : tasks.addGoogle(email, list)
  let signIns = 0

  const has = (email, scopes) => scopes.some((s) => granted.get(email)?.has(s))
  // Tokens say whose they are: `demo:<address>`, whatever they are for.
  const whose = (init) => String(new Headers(init?.headers).get('authorization') ?? '').replace(/^Bearer demo:/, '')

  function token(provider, form) {
    if (form.get('grant_type') === 'authorization_code') {
      // The code is the consent screen's: whose, and what was allowed.
      const [, email, scopes] = form.get('code').split(':')
      for (const s of Buffer.from(scopes, 'base64url').toString().split(' ')) granted.get(email)?.add(s)
      return answer({ access_token: `demo:${email}`, refresh_token: `demo:${email}`, id_token: idToken(email), expires_in: 3600, scope: [...granted.get(email)].join(' ') })
    }
    const email = form.get('refresh_token').replace(/^demo:/, '')
    if (provider === 'microsoft') {
      // Microsoft gives a token only for what was consented to, as AADSTS65001 says otherwise.
      const wanted = (form.get('scope') ?? '').split(' ').filter((s) => s && !BASIC.has(s))
      if (wanted.some((s) => !granted.get(email)?.has(s)))
        return answer({ error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented to use the application with ID demo.' }, 400)
    }
    return answer({ access_token: `demo:${email}`, expires_in: 3600, scope: [...granted.get(email)].join(' ') })
  }

  // A contact's `fields` are what the People API keeps of it besides, as it gives them: phoneNumbers, birthdays and so on;
  // `emails`, its other addresses. One is named by its `id`, else its `email`, else its name.
  const resourceOf = (c) => `people/${c.id ?? c.email ?? c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  const googlePerson = (c) => ({
    resourceName: resourceOf(c),
    etag: `etag-${resourceOf(c)}`,
    names: c.name ? [{ displayName: c.name }] : [],
    emailAddresses: [c.email, ...(c.emails ?? [])].filter(Boolean).map((value) => ({ value })),
    ...c.fields,
    ...(c.photo && { photos: [{ url: c.photo }] }),
    ...(c.organization && { organizations: [{ name: c.organization, ...(c.title && { title: c.title }), metadata: { primary: true } }] }),
    memberships: ['myContacts', ...(c.groups ?? [])].map((g) => ({ contactGroupMembership: { contactGroupResourceName: groupName(g) } })),
  })
  const groupName = (label) => `contactGroups/${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  // Labels made in the demo, which no contact is in yet, by account.
  const labelsMade = new Map()
  const labelsOf = (email) => [...new Set([...book.get(email).saved.flatMap((c) => c.groups ?? []), ...(labelsMade.get(email) ?? [])])]

  // Gmail's settings, which keep what is written to them, and the calendars, as the seed gives them.
  const outlook = new Map(accounts.filter((a) => a.kind === 'microsoft').map((a) => [a.email, { rules: [], reply: { status: 'disabled', externalAudience: 'all', internalReplyMessage: '', externalReplyMessage: '' } }]))
  const settings = new Map(accounts.map((a) => [a.email, { vacation: { enableAutoReply: false, ...vacation[a.email] }, filters: [], sendAs: [{ sendAsEmail: a.email, displayName: a.name, isPrimary: true, verificationStatus: 'accepted', signature: signatures[a.email] ? `<div>${signatures[a.email]}</div>` : '' }] }]))
  const at = (day, time, minutes = 0) => {
    const d = new Date()
    d.setDate(d.getDate() + day)
    d.setHours(...time.split(':').map(Number), 0, 0)
    return new Date(d.getTime() + minutes * 60_000).toISOString()
  }
  const calendarsOf = (email) => (calendars[email] ?? []).map((c, i) => ({ ...c, id: `cal${i}@group.calendar.google.com` }))

  function gmailApi(url, init, email) {
    const path = url.pathname.replace('/gmail/v1/users/me/', '')
    const own = settings.get(email)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : {}
    if (path === 'messages' && url.searchParams.get('q')?.startsWith('rfc822msgid:')) {
      const threadId = gmailMail?.threadOf(`<${url.searchParams.get('q').slice('rfc822msgid:'.length)}>`)
      return answer(threadId ? { messages: [{ id: 'found', threadId }], resultSizeEstimate: 1 } : { resultSizeEstimate: 0 })
    }
    if (path === 'settings/sendAs') return answer({ sendAs: own.sendAs })
    if (path.startsWith('settings/sendAs/') && method === 'PATCH') return answer(Object.assign(own.sendAs[0], body))
    if (path === 'settings/vacation') return answer(method === 'PUT' ? Object.assign(own.vacation, body) : own.vacation)
    if (path === 'settings/filters' && method === 'GET') return answer({ filter: own.filters })
    if (path === 'settings/filters' && method === 'POST') return answer((own.filters.push({ id: `filter${own.filters.length + 1}`, ...body }), own.filters.at(-1)))
    if (path.startsWith('settings/filters/') && method === 'DELETE') {
      own.filters = own.filters.filter((f) => f.id !== decodeURIComponent(path.split('/').pop()))
      return new Response(null, { status: 204 })
    }
  }

  // What Gmail's API is given to send: its metadata, with the conversation's thread ID, then the message as it is. Nothing
  // goes further than the backend's log and the account's Sent Mail.
  function gmailSend(init, email) {
    const body = Buffer.from(init.body)
    const boundary = new Headers(init.headers).get('content-type').match(/boundary=(\S+)/)[1]
    const [metadata, rest] = body.toString('latin1').split(/\r\nContent-Type: message\/rfc822\r\n\r\n/)
    const raw = Buffer.from(rest.slice(0, rest.lastIndexOf(`\r\n--${boundary}--`)), 'latin1')
    const { threadId = null } = JSON.parse(metadata.slice(metadata.indexOf('{'), metadata.lastIndexOf('}') + 1))
    const head = raw.toString().split('\r\n\r\n')[0].replace(/\r\n[ \t]+/g, ' ')
    const to = ['to', 'cc', 'bcc'].flatMap((name) => head.match(new RegExp(`^${name}:(.*)$`, 'im'))?.[1].match(/[^\s<>,"]+@[^\s<>,"]+/g) ?? [])
    console.log(`demo-sent: ${email} → ${to.join(', ')} (Gmail API${threadId ? `, thread ${threadId}` : ''})`)
    gmailMail?.sent(raw, threadId)
    return answer({ id: `sent${Date.now()}`, threadId: threadId ?? `thread${Date.now()}`, labelIds: ['SENT'] })
  }

  // Who is busy when, as the seed's `busy` gives it; anyone it leaves out keeps their calendar to themselves.
  const busyOf = (address) => busy[address]?.map((b) => ({ start: at(b.day, b.at), end: at(b.day, b.at, b.minutes) })) ?? null

  // Google's events as changed in the demo, by ID: what a PATCH gave them, as Google keeps it.
  const patched = new Map()
  // The events made in the demo, { calendar, event } as Google keeps them.
  const made = []
  // An event's `files` ({ name, url, type }) are the Drive files it links to; `organizer` ({ name, email }) invites the
  // account to it, and `zone` is the IANA zone its times are given in.
  function calendarApi(url, init, email) {
    const path = url.pathname.replace('/calendar/v3/', '')
    if (path === 'freeBusy' && init?.method === 'POST') {
      if (!has(email, [GOOGLE_FREE_BUSY])) return scopeShort(403)
      const { items } = JSON.parse(init.body)
      return answer({ calendars: Object.fromEntries(items.map(({ id }) => [id, busyOf(id) ? { busy: busyOf(id) } : { errors: [{ domain: 'global', reason: 'notFound' }], busy: [] }])) })
    }
    if (path === 'users/me/calendarList') return answer({ items: calendarsOf(email).map((c) => ({ id: c.id, summary: c.name, backgroundColor: c.color, accessRole: 'owner' })), nextSyncToken: 'list' })
    const one = path.match(/^calendars\/[^/]+\/events\/([^/]+)$/)
    if (one && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body))
      patched.set(decodeURIComponent(one[1]), { ...patched.get(decodeURIComponent(one[1])), ...body })
      console.log(`demo-calendar: ${email} changed ${decodeURIComponent(one[1])}: ${JSON.stringify(body)}`)
      return answer({ id: decodeURIComponent(one[1]) })
    }
    if (one && init?.method === 'DELETE') {
      patched.set(decodeURIComponent(one[1]), { ...patched.get(decodeURIComponent(one[1])), status: 'cancelled' })
      console.log(`demo-calendar: ${email} deleted ${decodeURIComponent(one[1])}`)
      return new Response(null, { status: 204 })
    }
    const found = path.match(/^calendars\/([^/]+)\/events$/)
    if (!found) return
    const calendarId = decodeURIComponent(found[1])
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      const id = `made${made.length}`
      made.push({ calendar: calendarId, event: { ...body, id, iCalUID: `${id}@google.com`, status: 'confirmed', organizer: { email, self: true } } })
      patched.set(id, {})
      console.log(`demo-calendar: ${email} made ${id}: ${JSON.stringify(body)}`)
      return answer({ id, iCalUID: `${id}@google.com` })
    }
    const calendar = calendarsOf(email).find((c) => c.id === calendarId)
    const items = (calendar?.events ?? []).map((e, i) => {
      const id = `${calendar.id.split('@')[0]}-e${i}`
      const attachments = (e.files ?? []).map((f) => ({ fileUrl: f.url, title: f.name, mimeType: f.type }))
      // `fromGmail`, one Gmail made from a mail, which says only what Google says of those to other apps.
      const gmail = e.fromGmail && { eventType: 'fromGmail', description: 'To see detailed information for automatically created events like this one, use the official Google Calendar app. https://g.co/calendar' }
      // `birthday`, one Google made of a contact's birthday, a day each year.
      const day = (n) => at(n, '00:00').slice(0, 10)
      const times = e.birthday ? { start: { date: day(e.day) }, end: { date: day(e.day + 1) }, recurrence: ['RRULE:FREQ=YEARLY'], eventType: 'birthday', transparency: 'transparent' } : { start: { dateTime: at(e.day, e.at), timeZone: e.zone }, end: { dateTime: at(e.day, e.at, e.minutes), timeZone: e.zone } }
      const organizer = e.organizer ? { email: e.organizer.email, displayName: e.organizer.name } : { email }
      return { id, status: 'confirmed', summary: e.summary, location: e.location, ...times, updated: new Date().toISOString(), organizer, attachments, ...gmail, ...patched.get(id) }
    })
    items.push(...made.filter((m) => m.calendar === calendarId).map((m) => ({ ...m.event, updated: new Date().toISOString(), ...patched.get(m.event.id) })))
    // Since its token, the events changed in the demo; at first, those not deleted.
    const since = url.searchParams.get('syncToken')
    return answer({ items: since ? items.filter((e) => patched.has(e.id)) : items.filter((e) => e.status !== 'cancelled'), nextSyncToken: 'events' })
  }

  // The contacts as they were when each sync token was given, by the token: asked with one, only those changed since come,
  // and those deleted marked so, as the People API does.
  const synced = new Map()
  function connections(email, url) {
    const all = book.get(email).saved.map(googlePerson)
    const now = new Map(all.map((p) => [p.resourceName, JSON.stringify(p)]))
    const since = url.searchParams.get('syncToken')
    const was = since && synced.get(since)
    if (since && !was) return answer({ error: { code: 400, message: 'Sync token is expired.', status: 'FAILED_PRECONDITION', details: [{ reason: 'EXPIRED_SYNC_TOKEN' }] } }, 400)
    const token = `sync-${synced.size + 1}`
    synced.set(token, now)
    const changed = was ? [...all.filter((p) => was.get(p.resourceName) !== now.get(p.resourceName)), ...[...was.keys()].filter((r) => !now.has(r)).map((resourceName) => ({ resourceName, metadata: { deleted: true } }))] : all
    return answer({ connections: changed, nextSyncToken: token })
  }

  async function people(url, init, email) {
    const path = url.pathname.replace('/v1/', '')
    const { name } = byEmail.get(email)
    if (path === 'people/me') return answer({ names: [{ displayName: name }], emailAddresses: [{ value: email }] })
    if (path === 'people/me/connections') return has(email, GOOGLE_READ_CONTACTS) ? connections(email, url) : scopeShort(403)
    if (path === 'contactGroups') {
      if (!has(email, GOOGLE_READ_CONTACTS)) return scopeShort(403)
      if (init?.method === 'POST') {
        if (!has(email, [GOOGLE_CONTACTS])) return scopeShort(403)
        const { name: label } = JSON.parse(init.body).contactGroup
        labelsMade.set(email, [...(labelsMade.get(email) ?? []), label])
        return answer({ resourceName: groupName(label), name: label, formattedName: label, groupType: 'USER_CONTACT_GROUP' })
      }
      const labels = labelsOf(email)
      return answer({
        contactGroups: [
          { resourceName: 'contactGroups/myContacts', name: 'myContacts', formattedName: 'My Contacts', groupType: 'SYSTEM_CONTACT_GROUP' },
          ...labels.map((label) => ({ resourceName: groupName(label), name: label, formattedName: label, groupType: 'USER_CONTACT_GROUP' })),
        ],
      })
    }
    // Who is in a label, changed by the contacts' names for them, people/<address>.
    const modify = path.match(/^(contactGroups\/[^/]+)\/members:modify$/)
    if (modify && init?.method === 'POST') {
      if (!has(email, [GOOGLE_CONTACTS])) return scopeShort(403)
      const label = labelsOf(email).find((l) => groupName(l) === modify[1])
      const { resourceNamesToAdd = [], resourceNamesToRemove = [] } = JSON.parse(init.body)
      for (const c of book.get(email).saved) {
        const named = resourceOf(c)
        if (resourceNamesToAdd.includes(named)) c.groups = [...new Set([...(c.groups ?? []), label])]
        if (resourceNamesToRemove.includes(named)) c.groups = (c.groups ?? []).filter((g) => g !== label)
      }
      return answer({})
    }
    if (path === 'otherContacts') return answer({ otherContacts: book.get(email).other.map(googlePerson) })
    if (path === 'people:createContact' && init?.method === 'POST') {
      if (!has(email, [GOOGLE_CONTACTS])) return scopeShort(403)
      const body = JSON.parse(init.body)
      const contact = { name: body.names?.[0]?.unstructuredName ?? '', email: body.emailAddresses[0].value, organization: body.organizations?.[0]?.name ?? '' }
      book.get(email).saved.push(contact)
      created.push({ account: email, provider: 'google', ...contact })
      return answer(googlePerson(contact))
    }
    // A contact deleted, or given a picture.
    const own = path.match(/^(people\/[^:]+):(deleteContact|updateContactPhoto)$/)
    const which = own && book.get(email).saved.findIndex((c) => resourceOf(c) === own[1])
    if (own && which >= 0 && ['DELETE', 'PATCH'].includes(init?.method)) {
      if (!has(email, [GOOGLE_CONTACTS])) return scopeShort(403)
      const [contact] = own[2] === 'deleteContact' ? book.get(email).saved.splice(which, 1) : [book.get(email).saved[which]]
      console.log(`demo-contacts: ${email} ${own[2] === 'deleteContact' ? 'deleted' : `gave a picture (${Buffer.from(JSON.parse(init.body).photoBytes, 'base64').length} bytes) to`} ${contact.name}`)
      return answer({})
    }
    // A contact read whole, and changed: the fields `updatePersonFields` names, as given.
    const update = path.match(/^(people\/[^:]+)(:updateContact)?$/)
    const contact = update && book.get(email).saved.find((c) => resourceOf(c) === update[1])
    if (contact && !update[2]) return answer(googlePerson(contact))
    if (contact && init?.method === 'PATCH') {
      if (!has(email, [GOOGLE_CONTACTS])) return scopeShort(403)
      const body = JSON.parse(init.body)
      for (const field of url.searchParams.get('updatePersonFields').split(',')) {
        if (field === 'names') contact.name = body.names?.[0]?.displayName ?? body.names?.[0]?.unstructuredName ?? ''
        else if (field === 'emailAddresses') [contact.email = contact.email, ...contact.emails] = (body.emailAddresses ?? []).map((e) => e.value)
        else if (field === 'organizations') [contact.organization, contact.title] = [body.organizations?.[0]?.name ?? '', body.organizations?.[0]?.title ?? '']
        else contact.fields = { ...contact.fields, [field]: body[field] }
      }
      console.log(`demo-contacts: ${email} changed ${contact.name}: ${JSON.stringify(Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'etag')))}`)
      return answer(googlePerson(contact))
    }
    return answer({ error: { message: 'Not in the demo.' } }, 404)
  }

  // Events deleted through Graph, by their IDs, which the delta leaves out from then on.
  const deleted = new Set()
  // Invitations answered through Graph, by their IDs, as Graph's response, which the delta gives again.
  const answered = new Map()
  // The events made through Graph, as Graph answered them, in the order made, each with its calendar.
  const madeEvents = []

  // A Microsoft account's calendars through Graph, as the seed gives them. An event with `weeks` repeats weekly that many
  // times, and its occurrences come from the delta as Graph sends them: no more than their times and their series, which
  // /me/events/<id> gives. One with an `organizer` ({ name, email }) invites the account, which said yes, or as `answer`
  // says, Graph's response ('notResponded', say), with the `guests` ({ name, email }) invited besides; `cancelled`, the
  // organizer called it off, and Graph marks it so, its title as Outlook puts it.
  function meetingEvent(email, meeting) {
    const found = calendarsOf(email).flatMap((c, ci) => (c.events ?? []).map((e, ei) => ({ e, id: `AAMk-cal${ci}-e${ei}` }))).find(({ e }) => e.day === meeting.day && e.at === meeting.at)
    return found ? { id: found.id, type: found.e.weeks ? 'seriesMaster' : 'singleInstance' } : null
  }

  function outlookCalendar(path, url, email, init) {
    const graphTime = (iso) => ({ dateTime: iso.replace('Z', '0000'), timeZone: 'UTC' })
    const mine = calendarsOf(email).map((c, i) => ({ ...c, id: `AAMk-cal${i}` }))
    const series = new Map()
    const viewOf = (calendar) =>
      (calendar.events ?? []).flatMap((e, i) => {
        const id = `${calendar.id}-e${i}`
        const owner = byEmail.get(email)?.name ?? shared.find((m) => m.email === email)?.name ?? ''
        const organizer = e.organizer ? { emailAddress: { name: e.organizer.name, address: e.organizer.email } } : { emailAddress: { name: owner, address: email } }
        const guests = (e.guests ?? []).map((g) => ({ emailAddress: { name: g.name, address: g.email }, status: { response: 'accepted' } }))
        const invited = e.organizer && { attendees: [{ emailAddress: organizer.emailAddress, status: { response: 'organizer' } }, ...guests], responseStatus: { response: answered.get(id) ?? e.answer ?? 'accepted' } }
        const whole = { id, iCalUId: `${id}@outlook`, subject: e.summary, location: { displayName: e.location ?? '' }, showAs: 'busy', isReminderOn: false, organizer, isOrganizer: !e.organizer, ...invited, ...(e.cancelled && { isCancelled: true }) }
        if (deleted.has(id)) return []
        if (!e.weeks) return [{ ...whole, type: 'singleInstance', start: graphTime(at(e.day, e.at)), end: graphTime(at(e.day, e.at, e.minutes)) }]
        series.set(id, { ...whole, type: 'seriesMaster', start: graphTime(at(e.day, e.at)), end: graphTime(at(e.day, e.at, e.minutes)), recurrence: { pattern: { type: 'weekly', interval: 1 }, range: { type: 'numbered', numberOfOccurrences: e.weeks } } })
        return Array.from({ length: e.weeks }, (_, n) => ({ id: `${id}-${n}`, type: 'occurrence', seriesMasterId: id, start: graphTime(at(e.day + 7 * n, e.at)), end: graphTime(at(e.day + 7 * n, e.at, e.minutes)) }))
      })
    const madeIn = (calendar, since = 0) => madeEvents.slice(since).filter((m) => m.calendar === calendar && !deleted.has(m.event.id)).map((m) => m.event)
    const views = new Map(mine.map((c) => [c.id, [...viewOf(c), ...madeIn(c.id)]]))
    const deltaLink = (calendar) => `https://graph.microsoft.com/v1.0/me/calendars/delta?calendar=${encodeURIComponent(calendar)}&made=${madeEvents.length}`
    if (path === 'me/calendars') return answer({ value: mine.map((c) => ({ id: c.id, name: c.name, hexColor: c.color, canEdit: true })) })
    // The delta link, asked again, says which of the calendar's events were deleted since, and gives those answered and
    // those made since it was given.
    if (path === 'me/calendars/delta') {
      const calendar = url.searchParams.get('calendar')
      const gone = calendar ? [...deleted].filter((id) => id.startsWith(`${calendar}-`)).map((id) => ({ id, '@removed': { reason: 'deleted' } })) : []
      const changed = calendar ? (views.get(calendar) ?? []).filter((e) => answered.has(e.id)) : []
      const made = calendar ? madeIn(calendar, Number(url.searchParams.get('made') ?? 0)) : []
      return answer({ value: [...gone, ...changed, ...made], '@odata.deltaLink': deltaLink(calendar) })
    }
    const making = path.match(/^me\/calendars\/([^/]+)\/events$/)
    if (making && init?.method === 'POST') {
      const calendar = decodeURIComponent(making[1])
      const body = JSON.parse(init.body)
      const id = `${calendar}-made${madeEvents.length}`
      const utc = ({ dateTime, timeZone }) => graphTime(new Date(instantOf(Date.parse(`${dateTime.slice(0, 19)}Z`), timeZone)).toISOString())
      const owner = byEmail.get(email)?.name ?? ''
      const event = { showAs: 'busy', isReminderOn: false, ...body, id, iCalUId: `${id}@outlook`, type: 'singleInstance', start: utc(body.start), end: utc(body.end), organizer: { emailAddress: { name: owner, address: email } }, isOrganizer: true }
      madeEvents.push({ calendar, event })
      console.log(`demo-calendar: ${email} made ${id}: ${JSON.stringify(body)}`)
      return answer(event, 201)
    }
    const answering = path.match(/^me\/events\/([^/]+)\/(accept|tentativelyAccept|decline)$/)
    if (answering && init?.method === 'POST') {
      answered.set(decodeURIComponent(answering[1]), { accept: 'accepted', tentativelyAccept: 'tentativelyAccepted', decline: 'declined' }[answering[2]])
      return new Response(null, { status: 202 })
    }
    if (path === 'me/calendar/getSchedule' && init?.method === 'POST') {
      const { schedules } = JSON.parse(init.body)
      const item = (b) => ({ status: 'busy', start: graphTime(b.start), end: graphTime(b.end) })
      return answer({ value: schedules.map((s) => (busyOf(s) ? { scheduleId: s, scheduleItems: busyOf(s).map(item) } : { scheduleId: s, error: { message: 'Not in this organisation.', responseCode: 'UnknownUser' } })) })
    }
    const view = path.match(/^me\/calendars\/([^/]+)\/calendarView\/delta$/)
    if (view) return answer({ value: views.get(decodeURIComponent(view[1])) ?? [], '@odata.deltaLink': deltaLink(decodeURIComponent(view[1])) })
    const event = path.match(/^me\/events\/([^/]+)$/)
    if (event && init?.method === 'DELETE') {
      deleted.add(decodeURIComponent(event[1]))
      return new Response(null, { status: 204 })
    }
    const found = event && (series.get(decodeURIComponent(event[1])) ?? [...views.values()].flat().find((e) => e.id === decodeURIComponent(event[1])))
    if (found) return answer(found)
  }

  async function graph(url, init, email) {
    const path = url.pathname.replace('/v1.0/', '')
    const denied403 = () => answer({ error: { code: 'ErrorAccessDenied', message: 'Access is denied. Check credentials and try again.' } }, 403)
    // Sending, from the signed-in mailbox or a shared one, as base64 MIME; Exchange files the copy where it went from.
    const sending = path.match(/^(?:me|users\/([^/]+))\/sendMail$/)
    if (sending && init?.method === 'POST') {
      const from = sending[1] ? decodeURIComponent(sending[1]) : email
      const raw = Buffer.from(String(init.body), 'base64')
      const refuse = () => answer({ error: { code: 'ErrorSendAsDenied', message: 'The user account which was used to submit this request does not have the right to send mail on behalf of the specified sending account.' } }, 403)
      if (sending[1]) {
        if (!has(email, ['https://graph.microsoft.com/Mail.Send.Shared'])) return denied403()
        const mailbox = shared.find((m) => m.email === from)
        // `send`: true (Send As, the default), 'behalf' (Send on Behalf only) or false (neither).
        if (!mailbox?.members.includes(email) || (mailbox.send ?? true) !== true) return refuse()
      } else {
        if (!has(email, ['https://graph.microsoft.com/Mail.Send'])) return denied403()
        // From another address, as Exchange does: on that mailbox's behalf, for a member with Send on Behalf, with them as
        // Sender and the copy in their own Sent Items.
        const said = raw.toString('utf8').match(/^From:.*<([^>]+)>/im)?.[1] ?? raw.toString('utf8').match(/^From:\s*(\S+@\S+)/im)?.[1]
        if (said && said.toLowerCase() !== email) {
          const mailbox = shared.find((m) => m.email === said.toLowerCase())
          if (!mailbox?.members.includes(email) || mailbox.send === false) return refuse()
          outlookMail?.sent(email, Buffer.concat([Buffer.from(`Sender: ${email}\r\n`), raw]))
          return new Response(null, { status: 202 })
        }
      }
      outlookMail?.sent(from, raw)
      return new Response(null, { status: 202 })
    }
    // The groups among whom the account writes to, which Graph's /me/people filters for.
    if (path === 'me/people') {
      if (!has(email, ['https://graph.microsoft.com/People.Read'])) return denied403()
      const value = (groups[email] ?? []).map((g) => ({ displayName: g.name, scoredEmailAddresses: [{ address: g.address }], personType: { class: 'Group', subclass: g.subclass ?? 'UnifiedGroup' } }))
      return answer({ value })
    }
    // A group by its address, and who is in it (a group's `members`, { name, address } each), for an account an admin let
    // read groups' members.
    const MEMBERS = ['https://graph.microsoft.com/GroupMember.Read.All', 'https://graph.microsoft.com/User.ReadBasic.All']
    const all = Object.values(groups).flat()
    if (path === 'groups') {
      if (!has(email, MEMBERS)) return denied403()
      const mail = url.searchParams.get('$filter')?.match(/^mail eq '(.*)'$/)?.[1]?.toLowerCase()
      return answer({ value: all.filter((g) => g.address.toLowerCase() === mail).map((g) => ({ id: g.address })) })
    }
    const ofGroup = path.match(/^groups\/([^/]+)\/members$/)
    if (ofGroup) {
      if (!has(email, MEMBERS)) return denied403()
      const found = all.find((g) => g.address === decodeURIComponent(ofGroup[1]))
      return answer({ value: (found?.members ?? []).map((m) => ({ displayName: m.name, mail: m.address })) })
    }
    // A shared mailbox's folders, for its members, as their own are below.
    const other = path.match(/^users\/([^/]+)\/(.*)$/)
    // A shared mailbox's calendars (the seed's `calendars` by its address), for members who allow them.
    if (other && /^calendars?\b|^events\b/.test(other[2])) {
      const mailbox = shared.find((m) => m.email === decodeURIComponent(other[1]))
      if (!mailbox?.members.includes(email) || !has(email, ['https://graph.microsoft.com/Calendars.ReadWrite.Shared'])) return denied403()
      return outlookCalendar(`me/${other[2]}`, url, mailbox.email, init) ?? answer({ error: { code: 'ErrorItemNotFound', message: 'Not in the demo.' } }, 404)
    }
    if (other) {
      const mailbox = shared.find((m) => m.email === decodeURIComponent(other[1]))
      if (!mailbox || !has(email, ['https://graph.microsoft.com/Mail.Read.Shared'])) return denied403()
      if (!mailbox.members.includes(email)) return denied403()
      const folder = (id, displayName) => ({ id, displayName, childFolderCount: 0 })
      const rest = other[2]
      if (rest === 'mailFolders/inbox') return answer(folder('shared-inbox-id', 'Inbox'))
      if (rest === 'mailFolders/archive') return answer(folder('shared-archive-id', 'Archive'))
      if (rest === 'mailFolders') return answer({ value: [folder('shared-inbox-id', 'Inbox'), folder('shared-archive-id', 'Archive')] })
      return answer({ error: { code: 'ErrorItemNotFound', message: 'Not in the demo.' } }, 404)
    }
    if (calendars[email] && byEmail.get(email)?.kind === 'microsoft') {
      const fromCalendar = outlookCalendar(path, url, email, init)
      if (fromCalendar) return fromCalendar
    }
    // Exchange's meeting messages, found by their Message-ID, as Mail.ReadBasic reads them; a message not about a meeting is
    // a plain one.
    if (path === 'me/messages' && url.searchParams.get('$filter')) {
      if (!has(email, ['https://graph.microsoft.com/Mail.ReadBasic'])) return answer({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 403)
      const id = url.searchParams.get('$filter').match(/^internetMessageId eq '(.*)'$/)?.[1]?.replace(/''/g, "'")
      return answer({ value: id ? [{ id: `msg-${Buffer.from(id).toString('base64url')}` }] : [] })
    }
    const read = path.match(/^me\/messages\/msg-([^/]+)$/)
    if (read) {
      const meeting = meetings[Buffer.from(decodeURIComponent(read[1]), 'base64url').toString()]
      if (!meeting) return answer({ '@odata.type': '#microsoft.graph.message', id: read[1], subject: '' })
      const graphTime = (iso) => ({ dateTime: iso.replace('Z', '0000'), timeZone: 'UTC' })
      return answer({
        '@odata.type': '#microsoft.graph.eventMessage',
        id: read[1],
        subject: meeting.subject,
        meetingMessageType: meeting.type,
        isAllDay: false,
        startDateTime: graphTime(at(meeting.day, meeting.at)),
        endDateTime: graphTime(at(meeting.day, meeting.at, meeting.minutes)),
        location: { displayName: meeting.location ?? '' },
        ...(url.searchParams.get('$expand') === 'microsoft.graph.eventMessage/event' && { event: meetingEvent(email, meeting) }),
      })
    }
    if (path === 'me/contacts' && init?.method === 'POST') {
      if (!has(email, [GRAPH_WRITE_CONTACTS])) return answer({ error: { code: 'ErrorAccessDenied', message: 'Access is denied. Check credentials and try again.' } }, 403)
      const body = JSON.parse(init.body)
      const contact = { id: `AAMk-${randomUUID().slice(0, 8)}`, name: body.displayName ?? '', email: body.emailAddresses[0].address, organization: body.companyName ?? '' }
      book.get(email).saved.push(contact)
      created.push({ account: email, provider: 'microsoft', ...contact })
      return answer({ ...body, id: contact.id }, 201)
    }
    // An Outlook contact as Graph gives it, named once for good: `fields` are Graph's own besides, mobilePhone and so on,
    // and `named` each address's own name, where one was written.
    const outlookPerson = (c) => ({ id: (c.id ??= `AAMk-${randomUUID().slice(0, 8)}`), displayName: c.name, emailAddresses: [c.email, ...(c.emails ?? [])].filter(Boolean).map((address) => ({ address, name: c.named?.[address] ?? c.name })), companyName: c.organization || null, jobTitle: c.title || null, ...c.fields })
    if (path === 'me/contacts') {
      if (!has(email, GRAPH_READ_CONTACTS)) return answer({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 403)
      return answer({ value: book.get(email).saved.map(outlookPerson) })
    }
    // One contact, read, changed, deleted or given a picture.
    const one = path.match(/^me\/contacts\/([^/]+)(\/photo\/\$value)?$/)
    const index = one ? book.get(email).saved.findIndex((c) => outlookPerson(c).id === decodeURIComponent(one[1])) : -1
    if (one && index >= 0) {
      const contact = book.get(email).saved[index]
      const method = init?.method ?? 'GET'
      if (method !== 'GET' && !has(email, [GRAPH_WRITE_CONTACTS])) return denied403()
      if (one[2] && method === 'GET') return answer({ error: { code: 'ErrorItemNotFound', message: 'No picture.' } }, 404)
      if (one[2]) {
        console.log(`demo-contacts: ${email} gave a picture (${Buffer.from(await new Response(init.body).arrayBuffer()).length} bytes) to ${contact.name}`)
        return new Response(null, { status: 200 })
      }
      if (method === 'DELETE') {
        book.get(email).saved.splice(index, 1)
        console.log(`demo-contacts: ${email} deleted ${contact.name}`)
        return new Response(null, { status: 204 })
      }
      if (method === 'PATCH') {
        const { displayName, emailAddresses, companyName, jobTitle, givenName, surname, ...fields } = JSON.parse(init.body)
        Object.assign(contact, { ...(displayName !== undefined && { name: displayName }), organization: companyName, title: jobTitle, fields: { ...contact.fields, ...fields } })
        ;[contact.email, ...contact.emails] = emailAddresses.map((e) => e.address)
        contact.named = Object.fromEntries(emailAddresses.map((e) => [e.address, e.name]))
        console.log(`demo-contacts: ${email} changed ${contact.name}: ${JSON.stringify({ emailAddresses, companyName, jobTitle, ...fields })}`)
      }
      return answer(outlookPerson(contact))
    }
    // No contact folders but the default one.
    if (path === 'me/contactFolders') return has(email, GRAPH_READ_CONTACTS) ? answer({ value: [] }) : answer({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 403)
    // The mailbox's own folders, inbox rules and automatic replies, which Outlook's filters and auto-reply sheets read and write.
    const own = outlook.get(email)
    if (own) {
      const folder = (id, displayName) => ({ id, displayName, childFolderCount: 0 })
      if (path === 'me/mailFolders/inbox') return answer(folder('inbox-id', 'Inbox'))
      if (path === 'me/mailFolders/archive') return answer(folder('archive-id', 'Archive'))
      if (path === 'me/mailFolders') return answer({ value: [folder('inbox-id', 'Inbox'), folder('archive-id', 'Archive')] })
      if (path === 'me/mailFolders/inbox/messageRules' && (init?.method ?? 'GET') === 'GET') return answer({ value: own.rules })
      if (path === 'me/mailFolders/inbox/messageRules' && init?.method === 'POST') return answer((own.rules.push({ id: `rule${own.rules.length + 1}`, ...JSON.parse(init.body) }), own.rules.at(-1)), 201)
      if (path.startsWith('me/mailFolders/inbox/messageRules/') && init?.method === 'DELETE') {
        own.rules = own.rules.filter((r) => r.id !== decodeURIComponent(path.split('/').pop()))
        return new Response(null, { status: 204 })
      }
      if (path === 'me/mailboxSettings/automaticRepliesSetting') return answer(own.reply)
      if (path === 'me/mailboxSettings' && init?.method === 'PATCH') return answer(Object.assign(own, { reply: JSON.parse(init.body).automaticRepliesSetting ?? own.reply }))
    }
    // Pictures, colleagues and mail folders: none, as before an admin allows them.
    return answer({ error: { code: 'ErrorItemNotFound', message: 'Not in the demo.' } }, 404)
  }

  /** A document's name, by Drive's file ID or the link Graph's shares have it by, where the account has it and allowed it. */
  function document(url, email) {
    const google = url.host === 'www.googleapis.com' && url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/)
    const shared = url.host === 'graph.microsoft.com' && url.pathname.match(/^\/v1\.0\/shares\/u!([^/]+)\/driveItem$/)
    if (!google && !shared) return null
    if (!has(email, [google ? DRIVE : GRAPH_FILES])) return google ? scopeShort(403) : answer({ error: { code: 'accessDenied', message: 'Access denied.' } }, 403)
    const at = (files[email] ?? []).findIndex((f) =>
      google ? documentOf(f.link)?.id === decodeURIComponent(google[1]) : f.link === Buffer.from(shared[1], 'base64url').toString(),
    )
    const file = files[email]?.[at]
    if (!file) return answer({ error: { code: 404, message: 'File not found.' } }, 404)
    // Who may open it, as Drive's permissions say, where the seed tells.
    const permissions = file.shared && [{ type: 'user', emailAddress: email }, ...file.shared.map((who) => (who === 'anyone' ? { type: 'anyone' } : { type: 'user', emailAddress: who }))]
    if (google) return answer({ name: file.name, ...(permissions && url.searchParams.get('fields')?.includes('permissions') && { permissions }) })
    return answer({ id: `doc-${at}`, name: file.name, parentReference: { driveId: 'drive' } })
  }

  /** Who may open a OneDrive or SharePoint document, by the item ID its share gave, as Graph's permissions say. */
  function permissionsOf(url, email) {
    const item = url.host === 'graph.microsoft.com' && url.pathname.match(/^\/v1\.0\/drives\/drive\/items\/doc-(\d+)\/permissions$/)
    if (!item) return null
    const file = files[email]?.[Number(item[1])]
    if (!file?.shared) return answer({ error: { code: 'accessDenied', message: 'Access denied.' } }, 403)
    return answer({
      value: [
        { roles: ['owner'], grantedToV2: { user: { email } } },
        ...file.shared.map((who) => (who === 'anyone' ? { roles: ['read'], link: { scope: 'anonymous' } } : { roles: ['read'], grantedToV2: { user: { email: who } } })),
      ],
    })
  }

  /** Files put in Drive or OneDrive, as Dispatch puts those too large to send, and the links to them. */
  async function uploads(url, init, email) {
    const method = init?.method ?? 'GET'
    const denied = (google) => (google ? scopeShort(403) : answer({ error: { code: 'accessDenied', message: 'Access denied.' } }, 403))
    // The file itself, to where starting the upload said, which is on the same path.
    if (url.host === 'www.googleapis.com' && method === 'PUT' && uploading.has(String(url))) {
      const { name } = uploading.get(String(url))
      const id = `up${uploaded.length + 1}DispatchDemo`
      uploaded.push({ email, name, bytes: Buffer.from(await new Response(init.body).arrayBuffer()).length, link: `https://drive.google.com/file/d/${id}/view?usp=drivesdk` })
      return answer({ id, webViewLink: uploaded.at(-1).link })
    }
    if (url.host === 'www.googleapis.com' && (url.pathname === '/drive/v3/files' || url.pathname === '/upload/drive/v3/files')) {
      if (!has(email, [DRIVE_UPLOADS])) return denied(true)
      if (method === 'GET') return answer({ files: folders.has(email) ? [{ id: folders.get(email) }] : [] })
      if (url.pathname === '/drive/v3/files') return answer({ id: folders.set(email, `folder-${email}`).get(email) })
      const name = JSON.parse(String(init.body)).name
      const location = `https://www.googleapis.com/upload/drive/v3/files?upload_id=${uploading.size + 1}`
      uploading.set(location, { email, name, kind: 'google' })
      return new Response(null, { status: 200, headers: { location } })
    }
    if (url.host === 'www.googleapis.com' && url.pathname.match(/^\/drive\/v3\/files\/[^/]+\/permissions$/)) return has(email, [DRIVE_UPLOADS]) ? answer({ id: 'anyoneWithLink' }) : denied(true)
    const session = url.host === 'graph.microsoft.com' && url.pathname.match(/^\/v1\.0\/me\/drive\/root:\/Dispatch\/(.+):\/createUploadSession$/)
    if (session) {
      if (!has(email, [GRAPH_UPLOADS])) return denied(false)
      const location = `https://graph.microsoft.com/upload/${uploading.size + 1}`
      uploading.set(location, { email, name: decodeURIComponent(session[1]), kind: 'microsoft' })
      return answer({ uploadUrl: location })
    }
    if (url.host === 'graph.microsoft.com' && method === 'PUT' && uploading.has(String(url))) {
      const { email: owner, name } = uploading.get(String(url))
      const [, end, total] = new Headers(init.headers).get('content-range').match(/-(\d+)\/(\d+)$/)
      if (Number(end) + 1 < Number(total)) return answer({ nextExpectedRanges: [`${Number(end) + 1}-`] }, 202)
      uploaded.push({ email: owner, name, bytes: Number(total), link: `https://1drv.ms/u/s!Demo${uploaded.length + 1}` })
      return answer({ id: `up-${uploaded.length}` }, 201)
    }
    const link = url.host === 'graph.microsoft.com' && url.pathname.match(/^\/v1\.0\/me\/drive\/items\/up-(\d+)\/createLink$/)
    if (link) return has(email, [GRAPH_UPLOADS]) ? answer({ link: { webUrl: uploaded[Number(link[1]) - 1].link } }) : denied(false)
    return null
  }

  async function fetch(input, init) {
    const url = new URL(String(input))
    const named = document(url, whose(init)) ?? permissionsOf(url, whose(init)) ?? (await uploads(url, init, whose(init)))
    if (named) return named
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init)
    if (url.host === 'oauth2.googleapis.com') return token('google', new URLSearchParams(String(init.body)))
    if (url.host === 'login.microsoftonline.com') return token('microsoft', new URLSearchParams(String(init.body)))
    if (url.host === 'gmail.googleapis.com' && url.pathname === '/upload/gmail/v1/users/me/messages/send') return gmailSend(init, whose(init))
    if (url.host === 'gmail.googleapis.com' && url.pathname.endsWith('/labels'))
      return answer({ labels: labels.map((l, i) => ({ id: `Label_${i}`, name: l.name, type: 'user', ...(l.color && { color: { backgroundColor: l.color, textColor: '#ffffff' } }) })) })
    if (url.host === 'people.googleapis.com') return people(url, init, whose(init))
    if (url.host === 'gmail.googleapis.com') {
      const fromGmail = gmailApi(url, init, whose(init))
      if (fromGmail) return fromGmail
    }
    if (url.host === 'www.googleapis.com' && url.pathname.startsWith('/calendar/v3/')) {
      const fromCalendar = calendarApi(url, init, whose(init))
      if (fromCalendar) return fromCalendar
    }
    // Tasks, once the account allowed them: Google says its scope is short, Microsoft that access is denied.
    const email = whose(init)
    const forTasks = url.host === 'tasks.googleapis.com' || (url.host === 'graph.microsoft.com' && url.pathname.startsWith('/v1.0/me/todo/'))
    if (forTasks && !has(email, [GOOGLE_TASKS, GRAPH_TASKS])) return url.host === 'tasks.googleapis.com' ? scopeShort(403) : answer({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 403)
    const fromTasks = tasks.answer(url, init, email)
    if (fromTasks) return fromTasks
    if (url.host === 'graph.microsoft.com') return graph(url, init, whose(init))
    return answer({ error: { message: 'Not in the demo.' } }, 404)
  }

  /** Where Dispatch would open the provider's sign-in page in the browser: kept for the consent screen instead. */
  function openExternal(link) {
    const url = new URL(link)
    const provider = url.host === 'accounts.google.com' ? 'google' : 'microsoft'
    const email = url.searchParams.get('login_hint') ?? ''
    // What the consent screen lists: all asked, mail included, but what the account has already allowed.
    const scopes = (url.searchParams.get('scope') ?? '').split(' ').filter((s) => s && !['openid', 'email', 'profile', 'offline_access'].includes(s) && !granted.get(email)?.has(s))
    pending.push({ id: ++signIns, provider, email, scopes, state: url.searchParams.get('state'), redirect: url.searchParams.get('redirect_uri') })
  }

  /**
   * A server on `port` for the driver, which the page may ask: GET /pending, the sign-in waiting for consent (or null);
   * POST /allow?id= allows it and goes back to Dispatch, as the provider's page would; GET /created, the contacts saved;
   * GET /uploaded, the files put in Drive and OneDrive; POST /contact?…, a contact changed as on a phone.
   */
  function listen(port) {
    return createServer(async (req, res) => {
      const url = new URL(req.url, 'http://localhost')
      const send = (body) => res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify(body))
      if (url.pathname === '/pending') return send(pending[0] ?? null)
      if (url.pathname === '/created') return send(created)
      if (url.pathname === '/uploaded') return send(uploaded)
      // A contact changed as a phone would change it: the one with `email` in `account`, given a `title` and a `mobile` number.
      if (url.pathname === '/contact' && req.method === 'POST') {
        const q = url.searchParams
        const contact = book.get(q.get('account'))?.saved.find((c) => c.email === q.get('email'))
        if (!contact) return send({ error: 'No such contact.' })
        const google = byEmail.get(q.get('account'))?.kind === 'google'
        if (q.has('title')) contact.title = q.get('title')
        if (q.has('mobile')) contact.fields = { ...contact.fields, ...(google ? { phoneNumbers: [{ value: q.get('mobile'), type: 'mobile' }] } : { mobilePhone: q.get('mobile') }) }
        console.log(`demo-contacts: ${q.get('account')} changed ${contact.name} on the phone: ${q}`)
        return send({ changed: contact.name })
      }
      if (url.pathname === '/allow' && req.method === 'POST') {
        const at = pending.findIndex((p) => p.id === Number(url.searchParams.get('id')))
        if (at < 0) return send({ error: 'No such sign-in.' })
        const [signIn] = pending.splice(at, 1)
        const code = `demo:${signIn.email}:${Buffer.from(signIn.scopes.join(' ')).toString('base64url')}`
        const back = await realFetch(`${signIn.redirect}?${new URLSearchParams({ state: signIn.state, code })}`)
        return send({ status: back.status })
      }
      res.writeHead(404, { 'access-control-allow-origin': '*' }).end()
    }).listen(port, '127.0.0.1')
  }

  return { fetch, openExternal, listen, created, uploaded }
}
