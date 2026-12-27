import { api, events, account, settled } from '../test/backend.ts'
import { mocks } from '../test/backend-mocks.ts'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../test/stand-in.ts'
import * as categories from './mail/categories.ts'
import * as calendars from './calendar/calendars.ts'
import { doer, settled as peopleSettled } from './contacts/writing.ts'
import * as kept from './mail/kept.ts'
import * as writing from './calendar/writing.ts'
import * as sources from './calendar/sources.ts'
import { changeEvent } from './calendar/events.ts'
import { reschedule } from './calendar/rescheduling.ts'
import { updateSettings } from './settings.ts'

vi.mock('./mail/categories.ts', { spy: true })

const { mail, smtp } = mocks
const FILES = ['routes/mail.ts', 'routes/compose.ts', 'routes/later.ts', 'routes/calendar.ts', 'routes/people.ts', 'routes/tasks.ts', 'routes/feeds.ts', 'routes/accounts.ts']

for (const kind of ['block', 'unblock', 'save', 'edit', 'group', 'members', 'label']) doer(kind, { where: () => '', run: async () => 'made', refused: () => {} })

const writes = () =>
  FILES.flatMap((file) => [...readFileSync(join(import.meta.dirname, file), 'utf8').matchAll(/app\.(post|put|patch|delete)\('(\/api\/[^']+)'/g)].map(([, method, path]) => `${method.toUpperCase()} ${path}`))

const QUIET = {
  'POST /api/feeds/open': 'fetches in the background, whose round tells `mail` when the feeds brought anything',
  'POST /api/links/access': 'asks who may open a linked document',
  'POST /api/cloud/upload': 'uploads a file for the draft that asks',
  'PUT /api/plan/hours': 'an event’s hours for moving are read when its card opens',
  'POST /api/templates': 'templates are read when a composer opens',
  'PATCH /api/templates/:id': 'templates are read when a composer opens',
  'DELETE /api/templates/:id': 'templates are read when a composer opens',
  'POST /api/send': 'the schedule tells once it went (schedule.js)',
  'POST /api/cli/send': 'the schedule tells once it went (schedule.js)',
  'POST /api/outbox/retry': 'the outbox tells once it did what waited',
  'POST /api/refresh': 'the sync tells `mail` for each folder that changed, and feeds when the fetch brought new items or corrected some',
  'PUT /api/autoreply': 'the auto-reply is read when Settings opens',
  'POST /api/filters': 'filters are read when Settings opens',
  'PUT /api/filters/:id': 'filters are read when Settings opens',
  'DELETE /api/filters/:id': 'filters are read when Settings opens',
  'PATCH /api/contacts': 'tells every window as it waits, as saving does (save-contact.test.js)',
  'POST /api/contacts/merge': 'tells every window as it waits, as editing does (merge.test.ts)',
  'POST /api/contacts/merge/undo': 'tells every window as it calls the merge off (merge.test.ts)',
  'POST /api/contacts/duplicates/apart': 'tells every window as it remembers (merge.test.ts)',
  'POST /api/contacts/unlink': 'tells every window as it stops syncing (merge.test.ts)',
  'POST /api/contacts/copy': 'tells every window as it waits, as editing does (copies.test.ts)',
  'POST /api/contacts/keep-apart': 'tells every window as it remembers (copies.test.ts)',
  'POST /api/sizes': 'only reads',
  'POST /api/conversation': 'only reads',
  'POST /api/unsubscribe': 'writes to the list, not to the mail',
  'POST /api/unmute': 'the mutes are read when a conversation opens',
  'POST /api/unmute-list': 'the mutes are read when a conversation opens',
  'POST /api/snooze': 'moves through the outbox, which tells (schedule.test.js)',
  'POST /api/schedule': 'the draft goes through the outbox, which tells; the schedule tells of the rest',
  'POST /api/unschedule': 'hands the draft back to the window that asks; the schedule tells',
  'POST /api/unremind': 'the schedule tells `scheduled` (schedule.js)',
  'POST /api/kept/:id/open': 'tells `kept`, as `POST /api/kept` does',
  'POST /api/accounts/:id/calendar': 'tells `calendar` once the account’s calendars are found (showCalendars in index.js)',
  'POST /api/free-busy': 'only reads',
  'POST /api/calendars/refresh':'tells `calendar` when the fetch brought a change, as each round of fetches does',
  'POST /api/address-books': 'tells `address-books` once the book is read, which needs its server (addressbooks.servers.test.js)',
  'POST /api/address-books/:id/refresh': 'tells `address-books` once the book is read again, which needs its server',
  'POST /api/tasks/reminders': 'tells `tasks` once macOS allows Reminders, which only a Mac asks',
  'POST /api/tasks/reminders/privacy': 'opens System Settings',
  'POST /api/maps': 'opens a map',
  'POST /api/accounts/:id/tasks': 'tells `tasks` once the account’s lists are found (showTasks in index.js)',
  'POST /api/discover': 'only reads',
  'POST /api/feeds/find': 'only reads',
  'POST /api/accounts/:id/shared': 'tells `accounts` once the shared mailbox is added (onAccountsChanged in shared.ts)',
  'POST /api/oauth': 'opens the browser to sign in; the account tells `accounts` once it is signed in',
  'POST /api/tasks/refresh': 'tells `tasks` when the fetch brought a change, as each round of fetches does',
}

const HOUR = 3600_000
const soon = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR)
const stamp = (at) => at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const lunch = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:lunch', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(new Date(+soon + HOUR))}`, 'SUMMARY:Lunch', 'ORGANIZER:mailto:anna@example.com', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:one@example.com', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
const rss = '<rss version="2.0"><channel><title>News</title><item><title>One</title><guid>1</guid><pubDate>Mon, 02 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>'
const feed = createServer((req, res) => (req.url === '/rss.xml' ? res.writeHead(200, { 'content-type': 'application/rss+xml' }).end(rss) : res.writeHead(200, { 'content-type': 'text/calendar' }).end(lunch)))
beforeAll(() => new Promise((resolve) => feed.listen(0, '127.0.0.1', resolve)))
afterAll(() => feed.close())
const walk = lunch.replace('UID:lunch', 'UID:walk').replace(/\r\nORGANIZER.*\r\nATTENDEE.*/, '')
const occurrence = (uid = 'walk') => calendars.occurrenceOf(home(), uid).id
const home = () => sources.writableCalendars()[0].id
async function withCalendar() {
  let walked = walk
  sources.addSource('told', (a) => a?.email === 'one@example.com', {
    calendars: async () => [{ remote: '/home/', name: 'Home', writable: true }],
    changes: async () => ({ cursor: null, all: [{ href: '/home/lunch.ics', ics: lunch }, { href: '/home/walk.ics', ics: walked }] }),
    create: async () => ({}),
    update: async (owner, calendar, target, patch) => {
      if (target.uid === 'walk' && patch.start) walked = changeEvent(walked, target, patch).ics
      return {}
    },
    remove: async () => ({}),
    respond: async () => ({}),
  })
  await calendars.refreshNow()
}
async function withPlanCalendar() {
  await withCalendar()
  updateSettings({ planCalendar: home() })
}

async function withTodoOver() {
  await withPlanCalendar()
  const midnight = new Date().setHours(0, 0, 0, 0)
  await api('event', { id: occurrence(), start: new Date(midnight).toISOString(), end: new Date(midnight + 60_000).toISOString(), allDay: false }, 'PATCH')
  await writing.settled()
}

let one
const item = { folder: 'INBOX', uid: 1, messageId: '<1@x>' }
const TELLS = {
  'POST /api/flag': () => [{ items: [{ accountId: one.id, ...item }], flag: 'seen', value: true }, 'mail'],
  'POST /api/move': () => [{ items: [{ accountId: one.id, ...item }], to: 'archive' }, 'mail'],
  'POST /api/cli/move': () => [{ ids: [`${one.id}:INBOX:1`], to: 'archive' }, 'mail'],
  'POST /api/restore': () => [{ moves: [{ accountId: one.id, from: 'Archive', to: 'INBOX', messages: [{ was: 1, uid: 9, messageId: '<1@x>' }] }] }, 'mail'],
  'POST /api/labels': () => [{ accountId: one.id, conversations: [{ threadId: 't1', ids: [], subject: 'Hi' }], add: ['Work'] }, 'mail'],
  'POST /api/mute': () => [{ threads: [{ items: [{ accountId: one.id, ...item }], ids: ['<1@x>'], threadId: null, subject: 'Hi' }] }, 'mail'],
  'POST /api/mute-list': () => [{ list: { accountId: one.id, id: 'news.example.com', name: 'News' }, threads: [{ items: [{ accountId: one.id, ...item }], ids: ['<1@x>'], threadId: null }] }, 'mail'],
  'POST /api/receipt': () => {
    mail.message.mockResolvedValue({ messageId: '<1@x>', headers: new Map([['disposition-notification-to', { value: [{ address: 'anna@example.com', name: 'Anna' }], text: 'Anna <anna@example.com>' }]]) })
    return [{ accountId: one.id, folder: 'INBOX', uid: 1, send: false }, 'mail']
  },
  'POST /api/drafts': () => [{ accountId: one.id, to: '', text: 'Hello', attachments: [], cc: '', bcc: '', subject: '' }, 'mail'],
  'POST /api/drafts/discard': () => [{ accountId: one.id, folder: 'Drafts', uid: 4 }, 'mail'],
  'POST /api/drafts/delete': () => [{ items: [{ accountId: one.id, folder: 'Drafts', uid: 4 }] }, 'mail'],
  'POST /api/drafts/undelete': async () => {
    mail.original.mockResolvedValue(Buffer.from('Subject: Hi\r\n\r\nHello\r\n'))
    const { body } = await api('drafts/delete', { items: [{ accountId: one.id, folder: 'Drafts', uid: 4 }] })
    await settled()
    return [{ undo: body.undo }, 'mail']
  },
  'POST /api/kept': () => [{ id: 'k1', draft: { accountId: one.id, to: '', text: 'Hello', cc: '', bcc: '', subject: '', attachments: [] }, open: false }, 'kept'],
  'DELETE /api/kept/:id': () => (kept.keep('k1', { accountId: one.id, to: '', text: 'Hello' }), [undefined, 'kept', 'kept/k1']),
  'POST /api/outbox/cancel': async () => {
    mail.reconnect.mockReturnValueOnce(new Promise(() => {}))
    await api('flag', { items: [{ accountId: one.id, ...item }], flag: 'seen', value: true })
    const { body } = await api('outbox')
    return [{ id: body.waiting[0].id }, 'mail']
  },
  'POST /api/folders': () => [{ accountId: one.id, name: 'Projects' }, 'folders'],
  'POST /api/folders/rename': () => [{ accountId: one.id, path: 'Work', name: 'Job' }, 'folders'],
  'POST /api/folders/delete': () => [{ accountId: one.id, path: 'Work' }, 'folders'],
  'POST /api/folders/empty': () => [{ accountId: one.id, path: 'Trash' }, 'mail'],
  'POST /api/folders/color': () => [{ accountId: one.id, path: 'Work', color: '#fb4c2f' }, 'folders'],
  'POST /api/categories': () => [{ accountId: one.id, name: 'Travel' }, 'folders'],
  'PATCH /api/categories': () => [{ accountId: one.id, name: 'Travel', to: 'Trips', color: '#fb4c2f' }, 'folders'],
  'DELETE /api/categories': () => [{ accountId: one.id, name: 'Travel' }, 'folders'],
  'POST /api/event': async () => (await withCalendar(), [{ calendar: home(), summary: 'Dentist', start: soon.toISOString(), end: new Date(+soon + HOUR).toISOString() }, 'calendar']),
  'PATCH /api/event': async () => (await withCalendar(), [{ id: occurrence(), summary: 'Brunch' }, 'calendar']),
  'POST /api/plan': async () => (await withPlanCalendar(), [{ title: 'Call grandma', day: soon.toISOString().slice(0, 10) }, 'calendar']),
  'POST /api/plan/done': async () => (await withPlanCalendar(), [{ id: occurrence(), done: true }, 'calendar']),
  'POST /api/plan/back': async () => (await withPlanCalendar(), updateSettings({ planMoves: true }), await reschedule(+soon + 3 * HOUR), await writing.settled(), [{ id: occurrence() }, 'calendar']),
  'POST /api/plan/replan': async () => (await withTodoOver(), [{}, 'calendar']),
  'POST /api/plan/replan/back': async () => (await withTodoOver(), await api('plan/replan', {}), await writing.settled(), [{}, 'calendar']),
  'DELETE /api/event': async () => (await withCalendar(), [{ id: occurrence() }, 'calendar']),
  'POST /api/event/answer': async () => (await withCalendar(), [{ id: occurrence('lunch'), answer: 'accepted' }, 'calendar']),
  'POST /api/rsvp': () => {
    mail.message.mockResolvedValue({ subject: 'Lunch', messageId: '<1@x>', attachments: [{ contentType: 'text/calendar', content: Buffer.from(lunch) }] })
    return [{ accountId: one.id, folder: 'INBOX', uid: 1, answer: 'accepted' }, 'calendar']
  },
  'POST /api/rsvp/propose': () => {
    mail.message.mockResolvedValue({ subject: 'Lunch', messageId: '<1@x>', attachments: [{ contentType: 'text/calendar', content: Buffer.from(lunch) }] })
    return [{ accountId: one.id, folder: 'INBOX', uid: 1, start: new Date(+soon + HOUR).toISOString(), end: new Date(+soon + 2 * HOUR).toISOString() }, 'calendar']
  },
  'POST /api/proposal': () => {
    const counter = lunch.replace('METHOD:REQUEST', 'METHOD:COUNTER').replace('mailto:anna@example.com', 'mailto:one@example.com').replace(/ATTENDEE.*/, 'ATTENDEE;PARTSTAT=TENTATIVE:mailto:anna@example.com')
    mail.message.mockResolvedValue({ subject: 'New time proposed: Lunch', messageId: '<2@x>', attachments: [{ contentType: 'text/calendar', content: Buffer.from(counter) }] })
    return [{ accountId: one.id, folder: 'INBOX', uid: 2, move: false }, 'calendar']
  },
  'POST /api/calendars': () => [{ url: `http://127.0.0.1:${feed.address().port}/team.ics` }, 'calendar'],
  'POST /api/calendars/:id/import': async () => (await withCalendar(), [{ files: ['BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:fair\r\nSUMMARY:Fair\r\nDTSTART:20300105T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'] }, 'calendar', `calendars/${home()}/import`]),
  'PATCH /api/calendars/:id': async () => (await withCalendar(), [{ name: 'House' }, 'calendar', `calendars/${home()}`]),
  'DELETE /api/calendars/:id': async () => (await withCalendar(), [undefined, 'calendar', `calendars/${home()}`]),
  'DELETE /api/accounts/:id/calendar': () => [undefined, 'calendar', `accounts/${one.id}/calendar`],
  'POST /api/block': () => [{ address: 'spam@pushy.example' }, 'people'],
  'POST /api/unblock': () => [{ address: 'spam@pushy.example' }, 'people'],
  'POST /api/no-answer': () => [{ accountId: one.id, messageId: '<1@x>', value: true }, 'people'],
  'POST /api/contacts/save': () => [{ accountId: gmail().id, addresses: ['ben@example.com'], name: 'Ben' }, 'people'],
  'POST /api/contacts/import': () => [{ accountId: gmail().id, files: ['BEGIN:VCARD\r\nFN:Cara\r\nEMAIL:cara@example.com\r\nEND:VCARD\r\n'] }, 'people'],
  'POST /api/groups': () => [{ place: { account: gmail().id }, name: 'Club' }, 'people'],
  'POST /api/groups/members': () => [{ place: { account: gmail().id }, id: 'contactGroups/club', add: { address: 'ben@example.com', name: 'Ben' } }, 'people'],
  'PATCH /api/groups': () => [{ place: { account: gmail().id }, id: 'contactGroups/club', name: 'Book club' }, 'people'],
  'DELETE /api/groups': () => [{ place: { account: gmail().id }, id: 'contactGroups/club' }, 'people'],
  'POST /api/account-contacts/:id/refresh': () => [{}, 'address-books', `account-contacts/${gmail().id}/refresh`],
  'DELETE /api/address-books/:id': () => [undefined, 'address-books', 'address-books/gone'],
  'DELETE /api/tasks/reminders': () => [undefined, 'tasks', 'tasks/reminders'],
  'POST /api/tasks': () => [{ list: 'local', title: 'Book the room' }, 'tasks'],
  'PATCH /api/tasks/:id': async () => [{ done: true }, 'tasks', `tasks/${await localTask()}`],
  'POST /api/tasks/:id/files': async () => [{ filename: 'a.txt', contentType: 'text/plain', content: 'YQ==' }, 'tasks', `tasks/${await localTask()}/files`],
  'DELETE /api/tasks/:id/files/:file': async () => {
    const id = await localTask()
    const { body } = await api(`tasks/${id}/files`, { filename: 'a.txt', contentType: 'text/plain', content: 'YQ==' })
    return [undefined, 'tasks', `tasks/${id}/files/${body.attachments[0].id}`]
  },
  'DELETE /api/tasks/:id': async () => [undefined, 'tasks', `tasks/${await localTask()}`],
  'POST /api/tasks/restore': () => [{ gone: [{ id: 'gone', list: 'local', title: 'Book the room', notes: '', due: null, remind: null, repeat: null, important: false, done: null, parent: null, created: '2026-01-01T00:00:00.000Z', attachments: [], mail: null }] }, 'tasks'],
  'DELETE /api/accounts/:id/tasks': () => [undefined, 'tasks', `accounts/${one.id}/tasks`],
  'PATCH /api/tasks/lists/:id': () => [{ hidden: true }, 'tasks', 'tasks/lists/local'],
  'POST /api/tasks/lists': () => [{ name: 'Errands' }, 'tasks'],
  'DELETE /api/tasks/lists/:id': async () => [undefined, 'tasks', `tasks/lists/${(await api('tasks/lists', { name: 'Errands' })).body.id}`],
  'POST /api/feeds': () => [{ url: `http://127.0.0.1:${feed.address().port}/rss.xml` }, 'folders'],
  'PATCH /api/feeds/:id': async () => [{ folder: 'News' }, 'folders', `feeds/${await followed()}`],
  'DELETE /api/feeds/:id': async () => [undefined, 'folders', `feeds/${await followed()}`],
  'POST /api/feeds/folders': () => [{ name: 'News' }, 'folders'],
  'POST /api/feeds/folders/rename': async () => (await api('feeds/folders', { name: 'News' }), [{ from: 'News', name: 'Reading' }, 'folders']),
  'POST /api/feeds/folders/delete': async () => (await api('feeds/folders', { name: 'News' }), [{ name: 'News' }, 'folders']),
  'POST /api/read-all': () => [{ accountId: 'feeds' }, 'mail'],
  'POST /api/feeds/opml': () => [{ text: `<opml version="2.0"><body><outline type="rss" text="Notes" xmlUrl="http://127.0.0.1:${feed.address().port}/rss.xml"/></body></opml>` }, 'folders'],
  'POST /api/accounts': () => [{ email: 'new@example.com', name: '', username: '', password: 'secret', imap: { host: 'imap.example.com', port: 993, secure: true }, smtp: { host: 'smtp.example.com', port: 465, secure: true } }, 'accounts'],
  'PATCH /api/accounts/:id': () => [{ label: 'Work' }, 'accounts', `accounts/${one.id}`],
  'DELETE /api/accounts/:id': () => [undefined, 'accounts', `accounts/${one.id}`],
  'POST /api/tasks/order': async () => [{ ids: [await localTask()] }, 'tasks'],
}

const followed = async () => (await api('feeds', { url: `http://127.0.0.1:${feed.address().port}/rss.xml` })).body.id

const localTask = async () => (await api('tasks', { list: 'local', title: 'Book the room' })).body.id

const gmail = () => account('me@gmail.com', { kind: 'google' })

async function next(stream, type) {
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 1000))
  const found = (async () => {
    for (;;) {
      const event = await stream.next()
      if (event.type === type) return event
    }
  })()
  return Promise.race([found, timeout])
}

describe('telling the windows', () => {
  beforeEach(() => {
    one = account('one@example.com')
    mail.listFolders.mockResolvedValue([{ path: 'Work', name: 'Work', role: null, parent: null }])
    standIn(categories, { makeCategory: async () => {}, changeCategory: async () => {}, deleteCategory: async () => {} })
  })

  it('names every route that changes mail as telling the windows or not', () => {
    const named = new Set([...Object.keys(QUIET), ...Object.keys(TELLS)])
    expect(writes().filter((route) => !named.has(route))).toEqual([])
    expect([...named].filter((route) => !writes().includes(route))).toEqual([])
  })

  it.each(Object.keys(TELLS))('%s tells every window', async (route) => {
    const [body, type, path = route.split(' /api/')[1]] = await TELLS[route]()
    const stream = await events()
    const { status, body: answer } = await api(path, body, route.split(' ')[0])
    expect(status, JSON.stringify(answer)).toBe(200)
    expect(await next(stream, type)).toMatchObject({ type })
    stream.close()
    await settled()
    await writing.settled()
    await peopleSettled()
  })
})
