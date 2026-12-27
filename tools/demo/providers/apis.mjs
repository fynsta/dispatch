import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { documentOf } from '../../../server/mail/doclinks.ts'
import { PERMISSIONS, PROVIDERS } from '../../../server/accounts/oauth.ts'
import { GMAIL_SCOPE, GOOGLE_CONTACTS_READ_SCOPE, GOOGLE_CONTACTS_WRITE_SCOPE, GOOGLE_DRIVE_SCOPE, GOOGLE_FREE_BUSY_SCOPE, GOOGLE_TASKS_SCOPE, GOOGLE_UPLOAD_SCOPE } from '../../../server/accounts/google.ts'
import { CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE, FILES_SCOPE, GRAPH_SEND_SCOPE, GROUP_MEMBERS_SCOPES, MAIL_WRITE_SCOPE, MAILBOX_SCOPES, PEOPLE_SCOPE, SHARED_CALENDAR_SCOPE, SHARED_READ_SCOPE, SHARED_SEND_SCOPE, TASKS_SCOPE, toGraph, UPLOAD_SCOPE } from '../../../server/accounts/graph.ts'
import { instantOf } from '../../../server/text/zones.ts'
import { fakeTasks } from '../../../test/fake-tasks.ts'
import { dayAt } from '../seeding.mjs'

const GOOGLE_READ_CONTACTS = [GOOGLE_CONTACTS_READ_SCOPE, GOOGLE_CONTACTS_WRITE_SCOPE]
const GRAPH_READ_CONTACTS = [CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE]
const MAILBOX = MAILBOX_SCOPES.split(' ')
const BASIC = new Set(PROVIDERS.microsoft.scope.split(' '))

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const scopeShort = (status) => answer({ error: { code: status, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }, status)
const graphDenied = () => answer({ error: { code: 'ErrorAccessDenied', message: 'Access is denied. Check credentials and try again.' } }, 403)
const driveDenied = () => answer({ error: { code: 'accessDenied', message: 'Access denied.' } }, 403)
const notInDemo = () => answer({ error: { code: 'ErrorItemNotFound', message: 'Not in the demo.' } }, 404)
function mailFolders(rest, prefix = '') {
  const folder = (name) => ({ id: `${prefix}${name.toLowerCase()}-id`, displayName: name, childFolderCount: 0 })
  if (rest === 'mailFolders/inbox') return answer(folder('Inbox'))
  if (rest === 'mailFolders/archive') return answer(folder('Archive'))
  if (rest === 'mailFolders') return answer({ value: [folder('Inbox'), folder('Archive')] })
  return null
}
const idToken = (email) => ['e30', Buffer.from(JSON.stringify({ email, name: '' })).toString('base64url'), 'demo'].join('.')

export function providers({ groups = {}, shared = [], outlookMail, accounts, categories = {}, tagged = [], contacts = {}, allowed = {}, denied = {}, labels = [], taskLists = {}, threads = {}, calendars = {}, busy = {}, vacation = {}, forwarding = {}, signatures = {}, files = {}, meetings = {}, welcome = false, zero, gmailMail, slowDown, realFetch }) {
  const byEmail = new Map(accounts.map((a) => [a.email, a]))
  const granted = new Map(
    accounts.map((a) => {
      const given = PERMISSIONS[a.kind].filter((p) => (p.atSignIn || p.id === 'calendars') && !denied[a.email]?.includes(p.id)).map((p) => p.id)
      const ids = new Set(welcome ? [] : [...given, ...(allowed[a.email] ?? [])])
      return [a.email, new Set([...(a.kind === 'google' && !welcome ? [GMAIL_SCOPE] : []), ...PERMISSIONS[a.kind].filter((p) => ids.has(p.id)).flatMap((p) => p.scopes)])]
    }),
  )
  const book = new Map(accounts.map((a) => [a.email, { saved: [...(contacts[a.email]?.saved ?? [])], other: [...(contacts[a.email]?.other ?? [])] }]))
  const created = []
  const uploaded = []
  const folders = new Map()
  const uploading = new Map()
  const pending = []
  const tasks = fakeTasks()
  for (const [thread, messageId] of Object.entries(threads)) tasks.threads.set(thread, messageId)
  for (const [email, lists] of Object.entries(taskLists)) for (const list of lists) byEmail.get(email)?.kind === 'microsoft' ? tasks.addMicrosoft(email, list) : tasks.addGoogle(email, list)
  let signIns = 0

  const has = (email, scopes) => scopes.some((s) => granted.get(email)?.has(s))
  const categoriesOf = {}
  const tags = new Map(tagged.map((m) => [`${m.email}\n${m.messageId}`, m.categories]))
  const tagsOf = (email, messageId) => tags.get(`${email}\n${messageId}`) ?? []
  const whose = (init) => String(new Headers(init?.headers).get('authorization') ?? '').replace(/^Bearer demo:/, '')

  function token(provider, form) {
    if (form.get('grant_type') === 'authorization_code') {
      const [, email, scopes] = form.get('code').split(':')
      for (const s of Buffer.from(scopes, 'base64url').toString().split(' ')) granted.get(email)?.add(s)
      return answer({ access_token: `demo:${email}`, refresh_token: `demo:${email}`, id_token: idToken(email), expires_in: 3600, scope: [...granted.get(email)].join(' ') })
    }
    const email = form.get('refresh_token').replace(/^demo:/, '')
    if (provider === 'microsoft') {
      const wanted = (form.get('scope') ?? '').split(' ').filter((s) => s && !BASIC.has(s))
      if (wanted.some((s) => !granted.get(email)?.has(s)))
        // Microsoft gives a token only for what was consented to.
        return answer({ error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented to use the application with ID demo.' }, 400)
    }
    return answer({ access_token: `demo:${email}`, expires_in: 3600, scope: [...granted.get(email)].join(' ') })
  }

  const resourceOf = (c) => `people/${c.id ?? c.email ?? c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  function googleWritten(contact, body, fields) {
    for (const field of fields) {
      if (field === 'names') contact.name = body.names?.[0]?.displayName ?? body.names?.[0]?.unstructuredName ?? ''
      else if (field === 'emailAddresses') [contact.email = contact.email, ...contact.emails] = (body.emailAddresses ?? []).map((e) => e.value)
      else if (field === 'organizations') [contact.organization, contact.title] = [body.organizations?.[0]?.name ?? '', body.organizations?.[0]?.title ?? '']
      else contact.fields = { ...contact.fields, [field]: body[field] }
    }
    return contact
  }
  function outlookWritten(contact, { displayName, emailAddresses, companyName, jobTitle, givenName, surname, ...fields }) {
    Object.assign(contact, { ...(displayName !== undefined && { name: displayName }), organization: companyName, title: jobTitle, fields: { ...contact.fields, ...fields } })
    ;[contact.email, ...contact.emails] = emailAddresses.map((e) => e.address)
    contact.named = Object.fromEntries(emailAddresses.map((e) => [e.address, e.name]))
    return contact
  }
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
  const labelsMade = new Map()
  const labelsOf = (email) => [...new Set([...book.get(email).saved.flatMap((c) => c.groups ?? []), ...(labelsMade.get(email) ?? [])])]

  const outlook = new Map(accounts.filter((a) => a.kind === 'microsoft').map((a) => [a.email, { rules: [], reply: { status: 'disabled', externalAudience: 'all', internalReplyMessage: '', externalReplyMessage: '' } }]))
  const settings = new Map(accounts.map((a) => [a.email, { vacation: { enableAutoReply: false, ...vacation[a.email] }, filters: [], sendAs: [{ sendAsEmail: a.email, displayName: a.name, isPrimary: true, verificationStatus: 'accepted', signature: signatures[a.email] ? `<div>${signatures[a.email]}</div>` : '' }] }]))
  const at = (day, time, minutes = 0) => new Date(dayAt(zero, day, time).getTime() + minutes * 60_000).toISOString()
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
    if (path === 'settings/forwardingAddresses') return answer({ forwardingAddresses: (forwarding[email] ?? []).map((forwardingEmail) => ({ forwardingEmail, verificationStatus: 'accepted' })) })
    if (path === 'settings/filters' && method === 'GET') return answer({ filter: own.filters })
    if (path === 'settings/filters' && method === 'POST') return answer((own.filters.push({ id: `filter${own.filters.length + 1}`, ...body }), own.filters.at(-1)))
    if (path.startsWith('settings/filters/') && method === 'DELETE') {
      own.filters = own.filters.filter((f) => f.id !== decodeURIComponent(path.split('/').pop()))
      return new Response(null, { status: 204 })
    }
  }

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

  const busyOf = (address) => busy[address]?.map((b) => ({ start: at(b.day, b.at), end: at(b.day, b.at, b.minutes) })) ?? null

  const patched = new Map()
  const made = []
  const inGoogle = () => made.map(({ calendar, event }) => ({ calendar, ...event, updated: new Date().toISOString(), ...patched.get(event.id) }))
  function calendarApi(url, init, email) {
    const path = url.pathname.replace('/calendar/v3/', '')
    if (path === 'freeBusy' && init?.method === 'POST') {
      if (!has(email, [GOOGLE_FREE_BUSY_SCOPE])) return scopeShort(403)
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
      const gmail = e.fromGmail && { eventType: 'fromGmail', description: 'To see detailed information for automatically created events like this one, use the official Google Calendar app. https://g.co/calendar' }
      const day = (n) => at(n, '00:00').slice(0, 10)
      const times = e.birthday ? { start: { date: day(e.day) }, end: { date: day(e.day + 1) }, recurrence: ['RRULE:FREQ=YEARLY'], eventType: 'birthday', transparency: 'transparent' } : { start: { dateTime: at(e.day, e.at), timeZone: e.zone }, end: { dateTime: at(e.day, e.at, e.minutes), timeZone: e.zone } }
      const organizer = e.organizer ? { email: e.organizer.email, displayName: e.organizer.name } : { email }
      return { id, status: 'confirmed', summary: e.summary, location: e.location, colorId: e.colorId, ...times, updated: new Date().toISOString(), organizer, attachments, ...gmail, ...patched.get(id) }
    })
    items.push(...inGoogle().filter((e) => e.calendar === calendarId))
    const since = url.searchParams.get('syncToken')
    return answer({ items: since ? items.filter((e) => patched.has(e.id)) : items.filter((e) => e.status !== 'cancelled'), nextSyncToken: 'events' })
  }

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
        if (!has(email, [GOOGLE_CONTACTS_WRITE_SCOPE])) return scopeShort(403)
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
    const modify = path.match(/^(contactGroups\/[^/]+)\/members:modify$/)
    if (modify && init?.method === 'POST') {
      if (!has(email, [GOOGLE_CONTACTS_WRITE_SCOPE])) return scopeShort(403)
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
      if (!has(email, [GOOGLE_CONTACTS_WRITE_SCOPE])) return scopeShort(403)
      const body = JSON.parse(init.body)
      const contact = googleWritten({}, body, Object.keys(body))
      book.get(email).saved.push(contact)
      created.push({ account: email, provider: 'google', ...contact })
      return answer(googlePerson(contact))
    }
    const own = path.match(/^(people\/[^:]+):(deleteContact|updateContactPhoto)$/)
    const which = own && book.get(email).saved.findIndex((c) => resourceOf(c) === own[1])
    if (own && which >= 0 && ['DELETE', 'PATCH'].includes(init?.method)) {
      if (!has(email, [GOOGLE_CONTACTS_WRITE_SCOPE])) return scopeShort(403)
      const [contact] = own[2] === 'deleteContact' ? book.get(email).saved.splice(which, 1) : [book.get(email).saved[which]]
      console.log(`demo-contacts: ${email} ${own[2] === 'deleteContact' ? 'deleted' : `gave a picture (${Buffer.from(JSON.parse(init.body).photoBytes, 'base64').length} bytes) to`} ${contact.name}`)
      return answer({})
    }
    const update = path.match(/^(people\/[^:]+)(:updateContact)?$/)
    const contact = update && book.get(email).saved.find((c) => resourceOf(c) === update[1])
    if (contact && !update[2]) return answer(googlePerson(contact))
    if (contact && init?.method === 'PATCH') {
      if (!has(email, [GOOGLE_CONTACTS_WRITE_SCOPE])) return scopeShort(403)
      const body = JSON.parse(init.body)
      googleWritten(contact, body, url.searchParams.get('updatePersonFields').split(','))
      console.log(`demo-contacts: ${email} changed ${contact.name}: ${JSON.stringify(Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'etag')))}`)
      return answer(googlePerson(contact))
    }
    return notInDemo()
  }

  const deleted = new Set()
  const answered = new Map()
  const madeEvents = []

  function meetingEvent(email, meeting) {
    const found = calendarsOf(email).flatMap((c, ci) => (c.events ?? []).map((e, ei) => ({ e, id: `AAMk-cal${ci}-e${ei}` }))).find(({ e }) => e.day === meeting.day && e.at === meeting.at)
    return found ? { id: found.id, type: found.e.weeks ? 'seriesMaster' : 'singleInstance' } : null
  }

  function outlookCalendar(path, url, email, init) {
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
        if (!e.weeks) return [{ ...whole, type: 'singleInstance', start: toGraph(at(e.day, e.at)), end: toGraph(at(e.day, e.at, e.minutes)) }]
        series.set(id, { ...whole, type: 'seriesMaster', start: toGraph(at(e.day, e.at)), end: toGraph(at(e.day, e.at, e.minutes)), recurrence: { pattern: { type: 'weekly', interval: 1 }, range: { type: 'numbered', numberOfOccurrences: e.weeks } } })
        return Array.from({ length: e.weeks }, (_, n) => ({ id: `${id}-${n}`, type: 'occurrence', seriesMasterId: id, start: toGraph(at(e.day + 7 * n, e.at)), end: toGraph(at(e.day + 7 * n, e.at, e.minutes)) }))
      })
    const madeIn = (calendar, since = 0) => madeEvents.slice(since).filter((m) => m.calendar === calendar && !deleted.has(m.event.id)).map((m) => m.event)
    const views = new Map(mine.map((c) => [c.id, [...viewOf(c), ...madeIn(c.id)]]))
    const deltaLink = (calendar) => `https://graph.microsoft.com/v1.0/me/calendars/delta?calendar=${encodeURIComponent(calendar)}&made=${madeEvents.length}`
    if (path === 'me/calendars') return answer({ value: mine.map((c) => ({ id: c.id, name: c.name, hexColor: c.color, canEdit: true })) })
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
      const utc = ({ dateTime, timeZone }) => toGraph(instantOf(dateTime.slice(0, 19), timeZone))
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
      const item = (b) => ({ status: 'busy', start: toGraph(b.start), end: toGraph(b.end) })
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
    const sending = path.match(/^(?:me|users\/([^/]+))\/sendMail$/)
    if (sending && init?.method === 'POST') {
      const from = sending[1] ? decodeURIComponent(sending[1]) : email
      const raw = Buffer.from(String(init.body), 'base64')
      const refuse = () => answer({ error: { code: 'ErrorSendAsDenied', message: 'The user account which was used to submit this request does not have the right to send mail on behalf of the specified sending account.' } }, 403)
      if (sending[1]) {
        if (!has(email, [SHARED_SEND_SCOPE])) return graphDenied()
        const mailbox = shared.find((m) => m.email === from)
        if (!mailbox?.members.includes(email) || (mailbox.send ?? true) !== true) return refuse()
      } else {
        if (!has(email, [GRAPH_SEND_SCOPE])) return graphDenied()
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
    if (path === 'me/people') {
      if (!has(email, [PEOPLE_SCOPE])) return graphDenied()
      const value = (groups[email] ?? []).map((g) => ({ displayName: g.name, scoredEmailAddresses: [{ address: g.address }], personType: { class: 'Group', subclass: g.subclass ?? 'UnifiedGroup' } }))
      return answer({ value })
    }
    const all = Object.values(groups).flat()
    if (path === 'groups') {
      if (!has(email, GROUP_MEMBERS_SCOPES)) return graphDenied()
      const mail = url.searchParams.get('$filter')?.match(/^mail eq '(.*)'$/)?.[1]?.toLowerCase()
      return answer({ value: all.filter((g) => g.address.toLowerCase() === mail).map((g) => ({ id: g.address })) })
    }
    const ofGroup = path.match(/^groups\/([^/]+)\/members$/)
    if (ofGroup) {
      if (!has(email, GROUP_MEMBERS_SCOPES)) return graphDenied()
      const found = all.find((g) => g.address === decodeURIComponent(ofGroup[1]))
      return answer({ value: (found?.members ?? []).map((m) => ({ displayName: m.name, mail: m.address })) })
    }
    const other = path.match(/^users\/([^/]+)\/(.*)$/)
    if (other && /^calendars?\b|^events\b/.test(other[2])) {
      const mailbox = shared.find((m) => m.email === decodeURIComponent(other[1]))
      if (!mailbox?.members.includes(email) || !has(email, [SHARED_CALENDAR_SCOPE])) return graphDenied()
      return outlookCalendar(`me/${other[2]}`, url, mailbox.email, init) ?? notInDemo()
    }
    if (other) {
      const mailbox = shared.find((m) => m.email === decodeURIComponent(other[1]))
      if (!mailbox?.members.includes(email) || !has(email, [SHARED_READ_SCOPE])) return graphDenied()
      return mailFolders(other[2], 'shared-') ?? notInDemo()
    }
    if (calendars[email] && byEmail.get(email)?.kind === 'microsoft') {
      const fromCalendar = outlookCalendar(path, url, email, init)
      if (fromCalendar) return fromCalendar
    }
    const master = (categoriesOf[email] ??= (categories[email] ?? []).map((c, i) => ({ id: `cat-${i}`, ...c })))
    if (path === 'me/outlook/masterCategories') {
      if (!has(email, MAILBOX)) return graphDenied()
      if (init?.method !== 'POST') return answer({ value: master })
      const made = { id: `cat-${randomUUID().slice(0, 8)}`, ...JSON.parse(init.body) }
      master.push(made)
      return answer(made, 201)
    }
    const category = path.match(/^me\/outlook\/masterCategories\/([^/]+)$/)
    if (category) {
      if (!has(email, MAILBOX)) return graphDenied()
      const at = master.findIndex((c) => c.id === decodeURIComponent(category[1]))
      if (at < 0) return notInDemo()
      if (init?.method === 'DELETE') return (master.splice(at, 1), new Response(null, { status: 204 }))
      return answer(Object.assign(master[at], JSON.parse(init.body)))
    }
    const message = (messageId) => ({ id: `msg-${Buffer.from(messageId).toString('base64url')}`, internetMessageId: messageId, categories: tagsOf(email, messageId) })
    if (path === 'me/messages' && url.searchParams.get('$filter')) {
      if (!has(email, MAILBOX)) return graphDenied()
      const filter = url.searchParams.get('$filter')
      const id = filter.match(/^internetMessageId eq '(.*)'$/)?.[1]?.replace(/''/g, "'")
      const name = filter.match(/^categories\/any\(c:c eq '(.*)'\)$/)?.[1]?.replace(/''/g, "'")
      if (name) return answer({ value: [...tags].filter(([key, list]) => key.startsWith(`${email}\n`) && list.includes(name)).map(([key]) => message(key.split('\n')[1])) })
      return answer({ value: id ? [message(id)] : [] })
    }
    const read = path.match(/^me\/messages\/msg-([^/]+)$/)
    if (read && init?.method === 'PATCH') {
      if (!has(email, [MAIL_WRITE_SCOPE])) return graphDenied()
      const messageId = Buffer.from(decodeURIComponent(read[1]), 'base64url').toString()
      tags.set(`${email}\n${messageId}`, JSON.parse(init.body).categories)
      return answer(message(messageId))
    }
    if (read) {
      const meeting = meetings[Buffer.from(decodeURIComponent(read[1]), 'base64url').toString()]
      if (!meeting) return answer({ '@odata.type': '#microsoft.graph.message', id: read[1], subject: '' })
      return answer({
        '@odata.type': '#microsoft.graph.eventMessage',
        id: read[1],
        subject: meeting.subject,
        meetingMessageType: meeting.type,
        isAllDay: false,
        startDateTime: toGraph(at(meeting.day, meeting.at)),
        endDateTime: toGraph(at(meeting.day, meeting.at, meeting.minutes)),
        location: { displayName: meeting.location ?? '' },
        ...(url.searchParams.get('$expand') === 'microsoft.graph.eventMessage/event' && { event: meetingEvent(email, meeting) }),
      })
    }
    if (path === 'me/contacts' && init?.method === 'POST') {
      if (!has(email, [CONTACTS_WRITE_SCOPE])) return graphDenied()
      const body = JSON.parse(init.body)
      const contact = outlookWritten({ id: `AAMk-${randomUUID().slice(0, 8)}`, name: '' }, body)
      book.get(email).saved.push(contact)
      created.push({ account: email, provider: 'microsoft', ...contact })
      return answer({ ...body, id: contact.id }, 201)
    }
    const outlookPerson = (c) => ({ id: (c.id ??= `AAMk-${randomUUID().slice(0, 8)}`), displayName: c.name, emailAddresses: [c.email, ...(c.emails ?? [])].filter(Boolean).map((address) => ({ address, name: c.named?.[address] ?? c.name })), companyName: c.organization || null, jobTitle: c.title || null, ...c.fields })
    if (path === 'me/contacts') {
      if (!has(email, GRAPH_READ_CONTACTS)) return graphDenied()
      const address = url.searchParams.get('$filter')?.match(/a\/address eq '(.*)'\)$/)?.[1]?.replace(/''/g, "'").toLowerCase()
      const saved = book.get(email).saved.filter((c) => !address || [c.email, ...(c.emails ?? [])].some((e) => e?.toLowerCase() === address))
      return answer({ value: saved.map(outlookPerson) })
    }
    const one = path.match(/^me\/contacts\/([^/]+)(\/photo\/\$value)?$/)
    const index = one ? book.get(email).saved.findIndex((c) => outlookPerson(c).id === decodeURIComponent(one[1])) : -1
    if (one && index >= 0) {
      const contact = book.get(email).saved[index]
      const method = init?.method ?? 'GET'
      if (method !== 'GET' && !has(email, [CONTACTS_WRITE_SCOPE])) return graphDenied()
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
        const { displayName, givenName, surname, ...changed } = JSON.parse(init.body)
        outlookWritten(contact, { displayName, ...changed })
        console.log(`demo-contacts: ${email} changed ${contact.name}: ${JSON.stringify(changed)}`)
      }
      return answer(outlookPerson(contact))
    }
    if (path === 'me/contactFolders') return has(email, GRAPH_READ_CONTACTS) ? answer({ value: [] }) : graphDenied()
    const own = outlook.get(email)
    if (own) {
      const folders = mailFolders(path.replace(/^me\//, ''))
      if (folders) return folders
      if (path === 'me/mailFolders/inbox/messageRules' && (init?.method ?? 'GET') === 'GET') return answer({ value: own.rules })
      if (path === 'me/mailFolders/inbox/messageRules' && init?.method === 'POST') return answer((own.rules.push({ id: `rule${own.rules.length + 1}`, ...JSON.parse(init.body) }), own.rules.at(-1)), 201)
      if (path.startsWith('me/mailFolders/inbox/messageRules/') && init?.method === 'DELETE') {
        own.rules = own.rules.filter((r) => r.id !== decodeURIComponent(path.split('/').pop()))
        return new Response(null, { status: 204 })
      }
      if (path === 'me/mailboxSettings/automaticRepliesSetting') return answer(own.reply)
      if (path === 'me/mailboxSettings' && init?.method === 'PATCH') return answer(Object.assign(own, { reply: JSON.parse(init.body).automaticRepliesSetting ?? own.reply }))
    }
    return notInDemo()
  }

  function document(url, email) {
    const google = url.host === 'www.googleapis.com' && url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/)
    const shared = url.host === 'graph.microsoft.com' && url.pathname.match(/^\/v1\.0\/shares\/u!([^/]+)\/driveItem$/)
    if (!google && !shared) return null
    if (!has(email, [google ? GOOGLE_DRIVE_SCOPE : FILES_SCOPE])) return google ? scopeShort(403) : driveDenied()
    const at = (files[email] ?? []).findIndex((f) =>
      google ? documentOf(f.link)?.id === decodeURIComponent(google[1]) : f.link === Buffer.from(shared[1], 'base64url').toString(),
    )
    const file = files[email]?.[at]
    if (!file) return answer({ error: { code: 404, message: 'File not found.' } }, 404)
    const permissions = file.shared && [{ type: 'user', emailAddress: email }, ...file.shared.map((who) => (who === 'anyone' ? { type: 'anyone' } : { type: 'user', emailAddress: who }))]
    if (google) return answer({ name: file.name, ...(permissions && url.searchParams.get('fields')?.includes('permissions') && { permissions }) })
    return answer({ id: `doc-${at}`, name: file.name, parentReference: { driveId: 'drive' } })
  }

  function permissionsOf(url, email) {
    const item = url.host === 'graph.microsoft.com' && url.pathname.match(/^\/v1\.0\/drives\/drive\/items\/doc-(\d+)\/permissions$/)
    if (!item) return null
    const file = files[email]?.[Number(item[1])]
    if (!file?.shared) return driveDenied()
    return answer({
      value: [
        { roles: ['owner'], grantedToV2: { user: { email } } },
        ...file.shared.map((who) => (who === 'anyone' ? { roles: ['read'], link: { scope: 'anonymous' } } : { roles: ['read'], grantedToV2: { user: { email: who } } })),
      ],
    })
  }

  async function uploads(url, init, email) {
    const method = init?.method ?? 'GET'
    const denied = (google) => (google ? scopeShort(403) : driveDenied())
    if (url.host === 'www.googleapis.com' && method === 'PUT' && uploading.has(String(url))) {
      const { name } = uploading.get(String(url))
      const id = `up${uploaded.length + 1}DispatchDemo`
      uploaded.push({ email, name, bytes: Buffer.from(await new Response(init.body).arrayBuffer()).length, link: `https://drive.google.com/file/d/${id}/view?usp=drivesdk` })
      return answer({ id, webViewLink: uploaded.at(-1).link })
    }
    if (url.host === 'www.googleapis.com' && (url.pathname === '/drive/v3/files' || url.pathname === '/upload/drive/v3/files')) {
      if (!has(email, [GOOGLE_UPLOAD_SCOPE])) return denied(true)
      if (method === 'GET') return answer({ files: folders.has(email) ? [{ id: folders.get(email) }] : [] })
      if (url.pathname === '/drive/v3/files') return answer({ id: folders.set(email, `folder-${email}`).get(email) })
      const name = JSON.parse(String(init.body)).name
      const location = `https://www.googleapis.com/upload/drive/v3/files?upload_id=${uploading.size + 1}`
      uploading.set(location, { email, name, kind: 'google' })
      return new Response(null, { status: 200, headers: { location } })
    }
    if (url.host === 'www.googleapis.com' && url.pathname.match(/^\/drive\/v3\/files\/[^/]+\/permissions$/)) return has(email, [GOOGLE_UPLOAD_SCOPE]) ? answer({ id: 'anyoneWithLink' }) : denied(true)
    const session = url.host === 'graph.microsoft.com' && url.pathname.match(/^\/v1\.0\/me\/drive\/root:\/Dispatch\/(.+):\/createUploadSession$/)
    if (session) {
      if (!has(email, [UPLOAD_SCOPE])) return denied(false)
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
    if (link) return has(email, [UPLOAD_SCOPE]) ? answer({ link: { webUrl: uploaded[Number(link[1]) - 1].link } }) : denied(false)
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
    const email = whose(init)
    const forTasks = url.host === 'tasks.googleapis.com' || (url.host === 'graph.microsoft.com' && url.pathname.startsWith('/v1.0/me/todo/'))
    if (forTasks && !has(email, [GOOGLE_TASKS_SCOPE, TASKS_SCOPE])) return url.host === 'tasks.googleapis.com' ? scopeShort(403) : graphDenied()
    const fromTasks = tasks.answer(url, init, email)
    if (fromTasks) return fromTasks
    if (url.host === 'graph.microsoft.com') return graph(url, init, whose(init))
    return notInDemo()
  }

  function openExternal(link) {
    const url = new URL(link)
    const provider = url.host === 'accounts.google.com' ? 'google' : 'microsoft'
    const email = url.searchParams.get('login_hint') ?? ''
    const scopes = (url.searchParams.get('scope') ?? '').split(' ').filter((s) => s && !['openid', 'email', 'profile', 'offline_access'].includes(s) && !granted.get(email)?.has(s))
    pending.push({ id: ++signIns, provider, email, scopes, state: url.searchParams.get('state'), redirect: url.searchParams.get('redirect_uri') })
  }

  function listen(port) {
    return createServer(async (req, res) => {
      const url = new URL(req.url, 'http://localhost')
      const send = (body) => res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify(body))
      if (url.pathname === '/pending') return send(pending[0] ?? null)
      if (url.pathname === '/created') return send(created)
      if (url.pathname === '/uploaded') return send(uploaded)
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
      if (url.pathname === '/events' && req.method === 'GET') return send(inGoogle().filter((e) => e.status !== 'cancelled'))
      if (url.pathname === '/events' && req.method === 'POST') {
        const { id, ...change } = Object.fromEntries(url.searchParams)
        if (!made.some((m) => m.event.id === id)) return send({ error: 'No such event.' })
        patched.set(id, { ...patched.get(id), ...change })
        console.log(`demo-calendar: ${id} changed on the phone: ${JSON.stringify(change)}`)
        return send({ changed: id })
      }
      if (url.pathname === '/slow-down' && req.method === 'POST') {
        slowDown(Object.fromEntries([...url.searchParams].map(([kind, ms]) => [kind, Number(ms)])))
        return send({})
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
