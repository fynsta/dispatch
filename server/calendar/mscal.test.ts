import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { CALENDAR_SCOPE } from '../accounts/graph.ts'
import * as oauth from '../accounts/oauth.ts'
import { unreachable } from '../net/reach.ts'
import * as calendars from './calendars.ts'
import { saveCalendarChoices } from './choices.ts'
import * as copy from './copy.ts'
import * as sources from './sources.ts'
import { foldLine } from '../text/contentlines.ts'
import * as mscal from './mscal.ts'
import * as reading from './reading.ts'
import * as writing from './writing.ts'

vi.mock('../accounts/oauth.ts', { spy: true })

let list
let occurrences
let changes
let gone
let asked
let base
let stored
let instances = []
let written = []
let failing = null
let attached = {}
let schedules = {}
let categories = []
const unasked = ({ originalStart, ...event }) => event
const only = (event, names) => Object.fromEntries(Object.entries(event).filter(([name]) => name === 'id' || names.includes(name)))
const listed = (id) => stored[id] ?? [...Object.values(occurrences), ...Object.values(changes)].flat().find((event) => event.id === id && !event['@removed'])
const server = createServer(async (req, res) => {
  const url = new URL(req.url, base)
  const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (req.method !== 'GET') {
    let text = ''
    for await (const chunk of req) text += chunk
    written.push({ method: req.method, path: decodeURIComponent(url.pathname), body: text ? JSON.parse(text) : null, ifMatch: req.headers['if-match'] })
    if (req.headers['if-match'] === 'W/"stale"') return send(412, { error: { code: 'ErrorIrresolvableConflict', message: 'The change key passed in the request does not match the current change key for the item.' } })
    if (req.method === failing) return send(500, { error: { code: 'ErrorInternalServerError', message: 'Something went wrong.' } })
    if (url.pathname.endsWith('/calendar/getSchedule')) return send(200, { value: JSON.parse(text).schedules.map((s) => schedules[s] ?? { scheduleId: s, error: { message: 'The user is not in this organisation.', responseCode: 'UnknownUser' } }) })
    if (url.pathname.match(/\/(accept|decline|tentativelyAccept)$/) && stored['standup-series']?.responseRequested === false && JSON.parse(text).sendResponse)
      return send(400, { error: { code: 'ErrorInvalidRequest', message: "Your request can't be completed. The meeting organizer hasn't requested a response." } })
    if (req.method === 'DELETE' || url.pathname.match(/\/(accept|decline|tentativelyAccept)$/)) return res.writeHead(202).end()
    return send(req.method === 'POST' ? 201 : 200, req.method === 'POST' ? { id: 'made' } : {})
  }
  asked.push({ path: decodeURIComponent(url.pathname), params: Object.fromEntries(url.searchParams), prefer: req.headers.prefer, auth: req.headers.authorization })
  url.pathname = url.pathname.replace(/^\/users\/[^/]+/, '/me')
  const files = url.pathname.match(/^\/beta\/me\/events\/([^/]+)\/attachments(?:\/([^/]+))?$/)
  if (files) {
    const all = attached[decodeURIComponent(files[1])] ?? []
    if (!files[2]) return send(200, { value: all.map(({ sourceUrl, ...listed }) => listed) })
    return send(200, all.find((a) => a.id === decodeURIComponent(files[2])))
  }
  const select = url.searchParams.get('$select')?.split(',')
  const byId = url.pathname.match(/^\/me\/events\/([^/]+)$/)
  const event = byId && listed(decodeURIComponent(byId[1]))
  if (event) return send(200, select ? only(event, select) : unasked(event))
  if (url.pathname === '/me/events/standup-series/instances') return send(200, { value: instances })
  if (url.pathname === '/me/events/standup-series')
    return send(200, { id: 'standup-series', start: graphTime(soon), end: graphTime(soon + HOUR / 4), recurrence: { pattern: { type: 'weekly', interval: 1 }, range: { type: 'numbered', startDate: day(soon), numberOfOccurrences: 4 } } })
  if (url.pathname === '/me/calendars') return send(200, { value: list })
  if (url.pathname === '/me/outlook/masterCategories') return send(200, { value: categories })
  const delta = url.searchParams.get('delta')
  if (delta && gone.has(delta)) return send(410, { error: { code: 'SyncStateNotFound', message: 'The sync state is gone.' } })
  if (delta) return send(200, { value: (changes[delta] ?? []).map(unasked), '@odata.deltaLink': `${base}/delta?delta=${delta}%2B` })
  const match = url.pathname.match(/^\/me\/calendars\/([^/]+)\/calendarView\/delta$/)
  if (!match) return send(404, { error: { code: 'NotFound', message: 'Not found' } })
  const id = decodeURIComponent(match[1])
  const all = (occurrences[id] ?? []).map(unasked)
  if (!url.searchParams.get('page')) return send(200, { value: all.slice(0, 1), '@odata.nextLink': `${url.href}&page=2` })
  return send(200, { value: all.slice(1), '@odata.deltaLink': `${base}/delta?delta=${encodeURIComponent(id)}-1` })
})

const web = fetch
const graphAt = (at) => vi.stubGlobal('fetch', (url, init) => web(String(url).replace(/^https:\/\/graph\.microsoft\.com\/(v1\.0\/)?/, `${at}/`), init))

beforeAll(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
  graphAt(base)
})
afterAll(() => server.close())

const HOUR = 3600_000
const soon = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR
const graphTime = (ms) => ({ dateTime: new Date(ms).toISOString().replace('Z', '0000').replace('.000', '.'), timeZone: 'UTC' })
const day = (ms) => new Date(ms).toLocaleDateString('sv')
const account = { id: 'm1', kind: 'microsoft', email: 'me@northwind.test', name: 'Me', calendar: { url: 'https://graph.microsoft.com/v1.0' }, imap: {}, smtp: {} }

const weekly = (n, extra = {}) => ({
  id: `standup-${n}`,
  iCalUId: 'standup@outlook',
  uid: 'standup@outlook',
  type: 'occurrence',
  subject: 'Standup',
  originalStart: new Date(soon + n * 7 * 24 * HOUR).toISOString(),
  start: graphTime(soon + n * 7 * 24 * HOUR),
  end: graphTime(soon + n * 7 * 24 * HOUR + HOUR / 4),
  isAllDay: false,
  showAs: 'busy',
  organizer: { emailAddress: { name: 'Anna', address: 'anna@northwind.test' } },
  attendees: [{ emailAddress: { name: 'Anna', address: 'anna@northwind.test' }, status: { response: 'accepted' } }],
  responseStatus: { response: 'tentativelyAccepted' },
  onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting' },
  ...extra,
})
const standups = { ...weekly(0, { id: 'standup-series', type: 'seriesMaster' }), recurrence: { pattern: { type: 'weekly', interval: 1 }, range: { type: 'noEnd', startDate: day(soon) } } }
const standupAt = (n, extra = {}) => ({ id: `standup-${n}`, type: 'occurrence', seriesMasterId: 'standup-series', start: graphTime(soon + n * 7 * 24 * HOUR), end: graphTime(soon + n * 7 * 24 * HOUR + HOUR / 4), ...extra })
const lunch = { id: 'lunch', iCalUId: 'lunch@outlook', type: 'singleInstance', subject: 'Lunch; with Lena, Jonas', start: graphTime(soon + 3 * HOUR), end: graphTime(soon + 4 * HOUR), isAllDay: false, showAs: 'free', location: { displayName: 'Café Rosa' }, bodyPreview: 'See you there.', isOrganizer: true, responseStatus: { response: 'organizer' } }
const trip = { id: 'trip', iCalUId: 'trip@outlook', type: 'singleInstance', subject: 'Trip', isAllDay: true, start: { dateTime: `${day(soon + 2 * 24 * HOUR)}T00:00:00.0000000`, timeZone: 'UTC' }, end: { dateTime: `${day(soon + 4 * 24 * HOUR)}T00:00:00.0000000`, timeZone: 'UTC' }, showAs: 'oof' }

beforeEach(() => {
  list = [
    { id: 'AAMk-cal', name: 'Calendar', hexColor: '#e74856', canEdit: true, isDefaultCalendar: true },
    { id: 'AAMk-team', name: 'Team', hexColor: '', canEdit: false },
  ]
  occurrences = { 'AAMk-cal': [weekly(0), weekly(1, { type: 'exception', subject: 'Standup, later', start: graphTime(soon + 7 * 24 * HOUR + 2 * HOUR), end: graphTime(soon + 7 * 24 * HOUR + 2.25 * HOUR) }), lunch, trip], 'AAMk-team': [] }
  changes = {}
  gone = new Set()
  asked = []
  written = []
  failing = null
  stored = {}
  attached = {}
  categories = []
  standIn(oauth, { accessToken: async () => 'token', hasScope: async () => true })
  saveCalendarChoices({ subscriptions: [], names: {}, colors: {}, hidden: [] })
  copy.open(mkdtempSync(join(tmpdir(), 'dispatch-mscal-')))
  saveAccount(account)
})
afterEach(() => copy.close())

const found = (from = soon - HOUR, to = soon + 30 * 24 * HOUR) => calendars.between(from, to)
const summaries = (...span) => found(...span).map((o) => o.summary)

describe('Microsoft calendars', () => {
  it('tells when colleagues are busy', async () => {
    schedules = {
      'anna@northwind.test': {
        scheduleId: 'Anna@northwind.test',
        scheduleItems: [
          { status: 'busy', start: graphTime(soon), end: graphTime(soon + HOUR) },
          { status: 'free', start: graphTime(soon + HOUR), end: graphTime(soon + 2 * HOUR) },
          { status: 'workingElsewhere', start: graphTime(soon + 2 * HOUR), end: graphTime(soon + 3 * HOUR) },
          { status: 'tentative', start: graphTime(soon + 3 * HOUR), end: graphTime(soon + 4 * HOUR) },
          { status: 'oof', start: graphTime(soon + 5 * HOUR), end: graphTime(soon + 6 * HOUR) },
        ],
      },
    }
    const iso = (ms) => new Date(ms).toISOString()
    expect(await mscal.busy(account, ['anna@northwind.test', 'someone@gmail.com'], iso(soon), iso(soon + 24 * HOUR))).toEqual({
      'anna@northwind.test': [
        { start: iso(soon), end: iso(soon + HOUR) },
        { start: iso(soon + 3 * HOUR), end: iso(soon + 4 * HOUR) },
        { start: iso(soon + 5 * HOUR), end: iso(soon + 6 * HOUR) },
      ],
      'someone@gmail.com': null,
    })
    expect(written.at(-1).body.startTime).toEqual({ dateTime: iso(soon).replace('Z', ''), timeZone: 'UTC' })
  })

  it('colors an event by its first category with a color', async () => {
    categories = [{ displayName: 'Holiday', color: 'none' }, { displayName: 'Clients', color: 'preset4' }]
    occurrences = { 'AAMk-cal': [{ ...lunch, categories: ['Holiday', 'Clients'] }, trip], 'AAMk-team': [] }
    await calendars.refreshNow()
    expect(found().map((o) => [o.summary, o.color])).toEqual([
      [lunch.subject, '#4fb14c'],
      ['Trip', null],
    ])
  })

  it('offers the categories with a color, and gives an event one', async () => {
    categories = [{ displayName: 'Holiday', color: 'none' }, { displayName: 'Clients', color: 'preset4' }]
    occurrences = { 'AAMk-cal': [lunch], 'AAMk-team': [] }
    await calendars.refreshNow()
    const [one] = found()
    expect(await writing.colorsOf(one.calendar)).toEqual([{ id: 'Clients', color: '#4fb14c', name: 'Clients' }])
    await (await writing.change(one.id, { color: { id: 'Clients', color: '#4fb14c' } })).done
    expect(written.at(-1)).toMatchObject({ method: 'PATCH', path: '/me/events/lunch', body: { categories: ['Clients'] } })
    expect(found()[0].color).toBe('#4fb14c')
    await (await writing.change(one.id, { color: null })).done
    expect(written.at(-1).body).toEqual({ categories: [] })
  })

  it('sees no one’s calendar from a personal account', async () => {
    expect(await mscal.busy({ ...account, email: 'me@outlook.com' }, ['anna@northwind.test'], new Date(soon).toISOString(), new Date(soon + HOUR).toISOString())).toEqual({ 'anna@northwind.test': null })
    expect(written).toEqual([])
  })

  it('of a shared mailbox are its own', async () => {
    const shared = saveAccount({ id: 'm2', kind: 'microsoft', via: account.id, email: 'info@northwind.test', name: 'Info', imap: {}, smtp: {} })
    expect((await mscal.calendars(shared)).map((c) => c.name)).toEqual(['Calendar', 'Team'])
    expect(asked[0].path).toBe('/users/info@northwind.test/calendars')
    expect(oauth.accessToken).toHaveBeenCalledWith(shared, 'https://graph.microsoft.com/Calendars.ReadWrite.Shared')
    oauth.accessToken.mockRejectedValue(new Error('AADSTS65001: The user or administrator has not consented to use the application.'))
    await expect(mscal.calendars(shared)).rejects.toMatchObject({ access: 'microsoft', permission: 'shared-calendars' })
  })

  it('asks Graph with a token for the calendars of their own', async () => {
    expect(await mscal.calendars(account)).toEqual([
      { remote: 'AAMk-cal', name: 'Calendar', color: '#e74856', writable: true, main: true },
      { remote: 'AAMk-team', name: 'Team', color: null, writable: false, main: false },
    ])
    expect(oauth.accessToken).toHaveBeenCalledWith(account, CALENDAR_SCOPE)
    expect(asked[0]).toMatchObject({ auth: 'Bearer token', prefer: expect.stringContaining('outlook.timezone="UTC"') })
    expect(asked[0].prefer).toContain('outlook.body-content-type="html"')
  })

  it('shows every page of occurrences over the span', async () => {
    await calendars.refreshNow()
    expect(sources.list().map((c) => [c.name, c.source, c.color, c.writable])).toEqual([
      ['Calendar', 'm1', '#e74856', true],
      ['Team', 'm1', null, false],
    ])
    const span = asked.find((a) => a.path.endsWith('/calendarView/delta')).params
    expect(Date.parse(span.endDateTime) - Date.parse(span.startDateTime)).toBeGreaterThan(700 * 24 * HOUR)
    expect(summaries()).toEqual(['Standup', 'Lunch; with Lena, Jonas', 'Trip', 'Standup, later'])
    const [standup, lunchFound, tripFound, later] = found()
    expect(standup).toMatchObject({ start: new Date(soon).toISOString(), answer: 'tentative', repeats: true, busy: true })
    expect(later.start).toBe(new Date(soon + 7 * 24 * HOUR + 2 * HOUR).toISOString())
    expect(lunchFound).toMatchObject({ busy: false, location: 'Café Rosa', answer: null })
    expect(tripFound).toMatchObject({ allDay: true, start: day(soon + 2 * 24 * HOUR), end: day(soon + 4 * 24 * HOUR) })
    expect(reading.event(standup.id)).toMatchObject({ meeting: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting', organizer: { name: 'Anna', address: 'anna@northwind.test' } })
    expect(reading.event(lunchFound.id)).toMatchObject({ description: 'See you there.' })
  })

  it('shows the OneDrive and SharePoint files an event links to, not the files it holds', async () => {
    occurrences['AAMk-cal'] = [weekly(0), { ...lunch, hasAttachments: true }]
    attached.lunch = [
      { '@odata.type': '#microsoft.graph.referenceAttachment', id: 'ref-1', name: 'Menu.docx', contentType: null, sourceUrl: 'https://contoso-my.sharepoint.com/personal/me/Documents/Menu.docx' },
      { '@odata.type': '#microsoft.graph.fileAttachment', id: 'file-1', name: 'map.png', contentType: 'image/png' },
    ]
    await calendars.refreshNow()
    const lunchFound = found().find((o) => o.summary.startsWith('Lunch'))
    expect(reading.event(lunchFound.id).files).toEqual([{ name: 'Menu.docx', url: 'https://contoso-my.sharepoint.com/personal/me/Documents/Menu.docx', type: null }])
    expect(asked.filter((a) => a.path.includes('/attachments')).map((a) => a.path)).toEqual(['/beta/me/events/lunch/attachments', '/beta/me/events/lunch/attachments/ref-1'])
  })

  it('gives occurrences of a series', async () => {
    const bare = (n, type = 'occurrence') => ({ id: `planning-${n}`, type, seriesMasterId: 'planning-series', start: graphTime(soon + n * 7 * 24 * HOUR), end: graphTime(soon + n * 7 * 24 * HOUR + HOUR) })
    stored['planning-series'] = {
      ...weekly(0, { id: 'planning-series', type: 'seriesMaster', iCalUId: 'planning@outlook', uid: 'planning@outlook', subject: 'Batch planning', location: { displayName: 'Room 2' }, body: { contentType: 'text', content: 'Agenda in the drive.' }, reminderMinutesBeforeStart: 10, isReminderOn: true }),
      recurrence: { pattern: { type: 'weekly', interval: 1 } },
    }
    stored['planning-1'] = { ...stored['planning-series'], ...bare(1, 'exception'), iCalUId: 'planning-1@outlook', subject: 'Batch planning, with mentors', originalStart: new Date(soon + 7 * 24 * HOUR).toISOString() }
    occurrences['AAMk-cal'] = [bare(0), bare(1, 'exception'), bare(2), { ...bare(3), seriesMasterId: 'gone-series' }]
    await calendars.refreshNow()
    expect(summaries()).toEqual(['Batch planning', 'Batch planning, with mentors', 'Batch planning', ''])
    const [first, changed, third] = found()
    expect(first).toMatchObject({ uid: 'planning@outlook', location: 'Room 2', repeats: true, answer: 'tentative', busy: true })
    expect(third).toMatchObject({ uid: 'planning@outlook', start: new Date(soon + 14 * 24 * HOUR).toISOString() })
    expect(changed.start).toBe(new Date(soon + 7 * 24 * HOUR).toISOString())
    expect(reading.event(first.id)).toMatchObject({ description: 'Agenda in the drive.', reminders: [10], meeting: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting', organizer: { address: 'anna@northwind.test' } })
    expect(asked.filter((a) => a.path === '/me/events/planning-series')).toHaveLength(1)
    expect(asked.filter((a) => a.path === '/me/events/planning-1').map((a) => a.params.$select)).toEqual(['originalStart', undefined])
  })

  it('keeps only the occurrence when the delta also returns its series master', async () => {
    stored['standup-series'] = { ...weekly(0, { id: 'standup-series', type: 'seriesMaster' }), recurrence: { pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday'] }, range: { type: 'noEnd', startDate: day(soon) } } }
    occurrences['AAMk-cal'] = [stored['standup-series'], { id: 'standup-0', type: 'occurrence', seriesMasterId: 'standup-series', start: graphTime(soon), end: graphTime(soon + HOUR / 4) }]
    await calendars.refreshNow()
    expect(summaries()).toEqual(['Standup'])
    expect(copy.data().prepare('SELECT count(*) AS n FROM resources WHERE calendar = ?').get(found()[0].calendar).n).toBe(1)
    expect(calendars.invitedIn(account.id, 'standup-series', new Date(soon).toISOString())).toMatchObject({ uid: 'standup@outlook', repeats: true })
    expect(calendars.invitedIn(account.id, 'standup-series', new Date(soon + HOUR).toISOString())).toBeNull()
  })

  it('fetches a fresh view for a cursor from before series were kept whole', async () => {
    const result = await mscal.changes(account, { remote: 'AAMk-cal', cursor: JSON.stringify({ version: 2, deltaLink: `${base}/delta?delta=old`, from: Date.now() }) })
    expect(result.all).toBeDefined()
    expect(asked.some((a) => a.path.endsWith('/calendarView/delta'))).toBe(true)
  })

  it('removes a series master if a later delta reports it', async () => {
    changes.next = [weekly(0, { id: 'standup-series', type: 'seriesMaster' })]
    const result = await mscal.changes(account, { remote: 'AAMk-cal', cursor: JSON.stringify({ version: 3, deltaLink: `${base}/delta?delta=next`, from: Date.now() }) })
    expect(result.changed).toEqual([])
    expect(result.removed).toEqual(['standup-series'])
  })

  it('reads all of an event’s notes, not the preview', async () => {
    const long = `${'Agenda. '.repeat(40)}\r\nJoin: https://teams.microsoft.com/l/meetup-join/1`
    occurrences['AAMk-cal'] = [
      { ...lunch, bodyPreview: long.slice(0, 255), body: { contentType: 'text', content: long } },
      { ...trip, bodyPreview: 'Pack', body: { contentType: 'html', content: '<html><body><p>Pack <b>boots</b></p><p><a href="https://maps.example/hut">The hut</a></p></body></html>' } },
    ]
    await calendars.refreshNow()
    const [lunchFound, tripFound] = found()
    expect(reading.event(lunchFound.id).description).toBe(long.replace('\r\n', '\n'))
    expect(reading.event(tripFound.id).description).toBe('Pack **boots**\n\n[The hut](https://maps.example/hut)')
  })

  it('takes in what the delta link says changed', async () => {
    await calendars.refreshNow()
    changes['AAMk-cal-1'] = [{ ...lunch, subject: 'Lunch, moved', start: graphTime(soon + 5 * HOUR), end: graphTime(soon + 6 * HOUR) }, { id: 'trip', '@removed': { reason: 'deleted' } }, { ...weekly(0), subject: 'Canceled: Standup', isCancelled: true }]
    expect(await calendars.refreshNow('m1')).toBe(true)
    expect(asked.some((a) => a.params.delta === 'AAMk-cal-1')).toBe(true)
    expect(summaries()).toEqual(['Canceled: Standup', 'Lunch, moved', 'Standup, later'])
    expect(found().find((o) => o.summary === 'Canceled: Standup')).toMatchObject({ status: 'cancelled', busy: false })
  })

  it('keeps a changed occurrence under its series’ UID', async () => {
    stored['standup-series'] = standups
    occurrences['AAMk-cal'] = [standups, standupAt(0), weekly(1, { type: 'exception', seriesMasterId: 'standup-series', iCalUId: 'standup-1@outlook', subject: 'Standup, in Room 2' })]
    await calendars.refreshNow()
    expect(found().map((o) => [o.summary, o.uid])).toEqual([
      ['Standup', 'standup@outlook'],
      ['Standup, in Room 2', 'standup@outlook'],
    ])
  })

  it('finds a moved occurrence by the time it had in its series', async () => {
    const moved = weekly(1, { type: 'exception', seriesMasterId: 'standup-series', iCalUId: 'standup-1@outlook', start: graphTime(soon + 9 * 24 * HOUR), end: graphTime(soon + 9 * 24 * HOUR + HOUR / 4) })
    stored['standup-series'] = standups
    occurrences['AAMk-cal'] = [standups, standupAt(0), moved]
    await calendars.refreshNow()
    const [, later] = found()
    expect(later.start).toBe(new Date(soon + 9 * 24 * HOUR).toISOString())
    expect(calendars.invitedOccurrence(account.id, 'standup@outlook', new Date(soon + 7 * 24 * HOUR).toISOString())).toBe(later.id)
  })

  it('drops an occurrence deleted in Outlook', async () => {
    stored['standup-series'] = standups
    occurrences['AAMk-cal'] = [standups, standupAt(0), standupAt(1), standupAt(2)]
    await calendars.refreshNow()
    changes['AAMk-cal-1'] = [standups, standupAt(0), standupAt(2)]
    await calendars.refreshNow('m1')
    expect(found().map((o) => o.start)).toEqual([soon, soon + 14 * 24 * HOUR].map((ms) => new Date(ms).toISOString()))
  })

  it('drops a series deleted in Outlook', async () => {
    stored['standup-series'] = standups
    occurrences['AAMk-cal'] = [standups, standupAt(0), standupAt(1), lunch]
    await calendars.refreshNow()
    changes['AAMk-cal-1'] = [{ id: 'standup-series', '@removed': { reason: 'deleted' } }]
    await calendars.refreshNow('m1')
    expect(summaries()).toEqual([lunch.subject])
  })

  it('fetches all of it again when Graph no longer knows the delta link', async () => {
    await calendars.refreshNow()
    gone.add('AAMk-cal-1')
    occurrences['AAMk-cal'] = [trip]
    await calendars.refreshNow('m1')
    expect(summaries()).toEqual(['Trip'])
  })

  it('asks to sign in again while Microsoft refuses the token', async () => {
    oauth.accessToken.mockRejectedValue(new Error('AADSTS65001: The user or administrator has not consented to use the application.'))
    await expect(mscal.checkAccess(account)).rejects.toMatchObject({ access: 'microsoft', message: expect.stringMatching(/^Sign in again to let Dispatch read this account’s calendars\. At work or school/) })
    oauth.accessToken.mockRejectedValue(new Error('Could not reach Microsoft.'))
    await expect(mscal.checkAccess(account)).rejects.not.toHaveProperty('access')
  })

  it('leaves Microsoft accounts whose calendars are not shown alone', async () => {
    saveAccount({ ...account, calendar: null })
    await calendars.refreshNow()
    expect(sources.list()).toEqual([])
    expect(asked).toEqual([])
  })
})

describe('the zones of Microsoft events', () => {
  it('keeps the zones Outlook gives an event', async () => {
    const flight = { ...lunch, id: 'flight', iCalUId: 'flight@outlook', subject: 'Flight to Tokyo', start: graphTime(soon), end: graphTime(soon + 12 * HOUR), originalStartTimeZone: 'W. Europe Standard Time', originalEndTimeZone: 'Asia/Tokyo' }
    occurrences['AAMk-cal'] = [flight, { ...lunch, originalStartTimeZone: 'Somewhere Standard Time', originalEndTimeZone: 'Somewhere Standard Time' }]
    await calendars.refreshNow()
    const [shown, plain] = calendars.between(soon - HOUR, soon + 13 * HOUR).map((o) => reading.event(o.id))
    expect(shown).toMatchObject({ start: new Date(soon).toISOString(), end: new Date(soon + 12 * HOUR).toISOString(), timeZone: 'Europe/Berlin', endTimeZone: 'Asia/Tokyo' })
    expect(plain).toMatchObject({ start: new Date(soon + 3 * HOUR).toISOString(), timeZone: null, endTimeZone: null })
  })
})

describe('writing to Microsoft calendars', () => {
  const calendar = { remote: 'AAMk-cal' }
  const occurrence = (n) => ({ href: `standup-${n}`, key: new Date(soon + n * 7 * 24 * HOUR).toISOString(), was: { start: new Date(soon + n * 7 * 24 * HOUR).toISOString(), end: new Date(soon + n * 7 * 24 * HOUR + HOUR / 4).toISOString() }, repeats: true, ics: 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:standup\r\nX-DISPATCH-SERIES:standup-series\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' })

  it('says Microsoft could not be reached as the network does', async () => {
    const closed = createServer()
    await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve))
    graphAt(`http://127.0.0.1:${closed.address().port}`)
    await new Promise((resolve) => closed.close(resolve))
    try {
      const error = await mscal.create(account, calendar, { summary: 'Lunch', start: '2026-11-03T11:30:00.000Z', end: '2026-11-03T12:30:00.000Z' }).catch((e) => e)
      expect(error.message).toBe('Couldn’t reach Microsoft.')
      expect(unreachable(error)).toBe(true)
    } finally {
      graphAt(base)
    }
  })

  it('makes an event on the zone’s clock with guests, reminder and a Teams link', async () => {
    await mscal.create(account, calendar, { summary: 'Lunch', location: 'Café Rosa', start: '2026-11-03T11:30:00.000Z', end: '2026-11-03T12:30:00.000Z', timeZone: 'Europe/Berlin', guests: [{ name: 'Anna', address: 'anna@northwind.test' }], reminders: [5], meeting: true })
    expect(written[0]).toEqual({
      method: 'POST',
      path: '/me/calendars/AAMk-cal/events',
      body: {
        subject: 'Lunch',
        location: { displayName: 'Café Rosa' },
        isAllDay: false,
        start: { dateTime: '2026-11-03T12:30:00', timeZone: 'Europe/Berlin' },
        end: { dateTime: '2026-11-03T13:30:00', timeZone: 'Europe/Berlin' },
        attendees: [{ emailAddress: { address: 'anna@northwind.test', name: 'Anna' }, type: 'required' }],
        isReminderOn: true,
        reminderMinutesBeforeStart: 5,
        isOnlineMeeting: true,
      },
    })
  })

  it('links an event to the files it is given', async () => {
    attached.lunch = [{ '@odata.type': '#microsoft.graph.referenceAttachment', id: 'ref-1', name: 'Old.docx', sourceUrl: 'https://contoso-my.sharepoint.com/old' }]
    await mscal.update(account, calendar, { href: 'lunch' }, { files: [{ name: 'Menu.pdf', url: 'https://1drv.ms/b/s!menu', type: 'application/pdf' }] })
    expect(written.slice(0, 2)).toEqual([
      { method: 'DELETE', path: '/beta/me/events/lunch/attachments/ref-1', body: null },
      {
        method: 'POST',
        path: '/beta/me/events/lunch/attachments',
        body: { '@odata.type': '#microsoft.graph.referenceAttachment', name: 'Menu.pdf', sourceUrl: 'https://1drv.ms/b/s!menu', providerType: 'oneDriveConsumer', permission: 'view', isFolder: false },
      },
    ])
    written = []
    await mscal.create(account, calendar, { summary: 'Review', start: '2026-11-03T11:30:00.000Z', end: '2026-11-03T12:30:00.000Z', files: [{ name: 'Plan.docx', url: 'https://contoso.sharepoint.com/plan', type: null }] })
    expect(written.map((w) => [w.method, w.path, w.body.providerType])).toEqual([
      ['POST', '/me/calendars/AAMk-cal/events', undefined],
      ['POST', '/beta/me/events/made/attachments', 'oneDriveBusiness'],
    ])
  })

  it('ends an event on another zone’s clock where the draft gives one', async () => {
    await mscal.create(account, calendar, { summary: 'Flight to Hong Kong (QR 306)', start: '2026-11-11T22:55:00.000Z', end: '2026-11-12T06:50:00.000Z', timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' })
    expect(written[0].body).toMatchObject({ start: { dateTime: '2026-11-12T01:55:00', timeZone: 'Asia/Qatar' }, end: { dateTime: '2026-11-12T14:50:00', timeZone: 'Asia/Hong_Kong' } })
  })

  it('makes an event given no zone in this machine’s', async () => {
    await mscal.create(account, calendar, { summary: 'Dentist', start: '2026-11-03T11:30:00.000Z', end: '2026-11-03T12:30:00.000Z', allDay: false })
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(written[0].body).toMatchObject({ start: { timeZone: here }, end: { timeZone: here } })
  })

  it('sends the notes only when they changed', async () => {
    const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:lunch@outlook\r\nDESCRIPTION:Bring the plans\\, please.\\nJoin: https://teams.example/1\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'
    const resource = { href: 'lunch', repeats: false, ics }
    stored.lunch = { ...lunch, body: { contentType: 'html', content: '<html><body><p>Bring the plans, please.</p><p>Join: https://teams.example/1</p></body></html>' } }
    await mscal.update(account, calendar, resource, { summary: 'Lunch', description: 'Bring the plans, please.\nJoin: https://teams.example/1' })
    expect(written[0].body).toEqual({ subject: 'Lunch' })
    await mscal.update(account, calendar, resource, { description: 'Bring the plans.' })
    expect(written[1].body).toEqual({ body: { contentType: 'text', content: 'Bring the plans.' } })
  })

  it('keeps a Teams meeting’s block to join it when its notes change', async () => {
    const line = '<div style="width:100%"><span style="white-space:nowrap;color:#5F5F5F;opacity:.36;">________________________________________________________________________________</span></div>'
    const block = `${line}<div class="me-email-text" lang="en-US"><div><span class="me-email-text">Microsoft Teams meeting</span></div><div><a class="me-email-headline" href="https://teams.microsoft.com/l/meetup-join/19%3ameeting">Join the meeting now</a></div><div>Meeting ID: 123 456 789</div></div>${line}`
    stored.lunch = { ...lunch, isOnlineMeeting: true, body: { contentType: 'html', content: `<html><head><meta charset="utf-8"></head><body><div class="elementToProof">Bring the plans.<br></div><br>${block}</body></html>` } }
    const shown = `${'_'.repeat(80)}\nMicrosoft Teams meeting\nJoin the meeting now<https://teams.microsoft.com/l/meetup-join/19%3ameeting>\nMeeting ID: 123 456 789\n${'_'.repeat(80)}`
    const ics = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:lunch@outlook\r\nDESCRIPTION:Bring the plans.\\n\\n${shown.replace(/\n/g, '\\n')}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
    const resource = { href: 'lunch', repeats: false, ics }
    await mscal.update(account, calendar, resource, { description: `Bring the plans & the budget.\n\n${shown}` })
    expect(asked.at(-1)).toMatchObject({ path: '/me/events/lunch', prefer: expect.stringContaining('outlook.body-content-type="html"') })
    expect(written[0].body).toEqual({ body: { contentType: 'html', content: `<html><body><p>Bring the plans &amp; the budget.</p>${block}</body></html>` } })
    await mscal.update(account, calendar, resource, { description: 'Bring the plans.\nAnd the budget.' })
    expect(written[1].body.body.content).toBe(`<html><body><p>Bring the plans.<br>\nAnd the budget.</p>${block}</body></html>`)
    const wrapped = `<div><!--[if mso]></div><![endif]-->${block}</div>`
    stored.lunch.body.content = `<html><body><div>Bring the plans.</div>${wrapped}</body></html>`
    await mscal.update(account, calendar, resource, { description: 'Bring the plans.' })
    expect(written[2].body.body.content).toBe(`<html><body><p>Bring the plans.</p>${wrapped}</body></html>`)
  })

  it('does not overwrite an event changed elsewhere meanwhile', async () => {
    await mscal.update(account, calendar, { href: 'lunch', repeats: false, etag: 'W/"1"' }, { summary: 'Lunch' })
    await mscal.remove(account, calendar, { href: 'lunch', repeats: false, etag: 'W/"1"' })
    expect(written.map((w) => w.ifMatch)).toEqual(['W/"1"', 'W/"1"'])
    await expect(mscal.update(account, calendar, { href: 'lunch', repeats: false, etag: 'W/"stale"' }, { summary: 'Lunch' })).rejects.toThrow('changed elsewhere meanwhile')
  })

  it('changes an occurrence or its series', async () => {
    await mscal.update(account, calendar, occurrence(1), { summary: 'Once' }, { which: 'one' })
    expect(written[0]).toEqual({ method: 'PATCH', path: '/me/events/standup-1', body: { subject: 'Once' } })
    const later = (ms) => new Date(soon + 7 * 24 * HOUR + ms).toISOString()
    const lateAt = Math.floor(soon / (24 * HOUR)) * 24 * HOUR + 2 * 24 * HOUR + 23.5 * HOUR
    const by = lateAt - soon
    await mscal.update(account, calendar, occurrence(1), { start: later(by), end: later(by + HOUR), allDay: false }, { which: 'all' })
    expect(written[1]).toMatchObject({ method: 'PATCH', path: '/me/events/standup-series', body: { start: { timeZone: 'Europe/Berlin' }, end: { timeZone: 'Europe/Berlin' }, recurrence: { range: { startDate: day(lateAt) } } } })
    await mscal.update(account, calendar, occurrence(1), { start: later(by), end: later(by + HOUR), allDay: false, timeZone: 'Europe/Berlin' }, { which: 'all' })
    expect(written[2].body.start.timeZone).toBe('Europe/Berlin')
    expect(written[2].body.recurrence.range.startDate).toBe(day(lateAt))
    expect(day(lateAt)).not.toBe(new Date(lateAt).toISOString().slice(0, 10))
    await mscal.remove(account, calendar, occurrence(2), { which: 'one' })
    await mscal.remove(account, calendar, occurrence(2), { which: 'all' })
    await mscal.respond(account, calendar, occurrence(2), 'tentative')
    expect(written.slice(3)).toEqual([
      { method: 'DELETE', path: '/me/events/standup-2', body: null },
      { method: 'DELETE', path: '/me/events/standup-series', body: null },
      { method: 'POST', path: '/me/events/standup-series/tentativelyAccept', body: { sendResponse: true } },
    ])
  })

  it('answers one occurrence alone, and all of a series', async () => {
    const moved = { seriesMasterId: 'standup-series', type: 'exception', subject: 'Standup, later', start: graphTime(soon + 7 * 24 * HOUR + 2 * HOUR), end: graphTime(soon + 7 * 24 * HOUR + 2.25 * HOUR) }
    occurrences['AAMk-cal'] = [weekly(0, { seriesMasterId: 'standup-series' }), weekly(1, moved), weekly(2, { seriesMasterId: 'standup-series' }), lunch, trip]
    stored['standup-1'] = weekly(1, moved)
    await calendars.refreshNow()
    const [standup, , , later] = found()
    const answers = () => [reading.event(standup.id).answer, reading.event(later.id).answer]
    await (await writing.respond(standup.id, 'accepted')).given()
    await writing.settled()
    expect(written.slice(-2)).toEqual([
      { method: 'POST', path: '/me/events/standup-series/accept', body: { sendResponse: true } },
      { method: 'POST', path: '/me/events/standup-1/accept', body: { sendResponse: true } },
    ])
    expect(answers()).toEqual(['accepted', 'accepted'])
    await (await writing.respond(later.id, 'declined', { which: 'one' })).given()
    expect(written.at(-1)).toEqual({ method: 'POST', path: '/me/events/standup-1/decline', body: { sendResponse: true } })
    expect(answers()).toEqual(['accepted', 'declined'])
    written = []
    await (await writing.respond(standup.id, 'tentative')).given()
    await writing.settled()
    expect(written).toEqual([
      { method: 'POST', path: '/me/events/standup-series/tentativelyAccept', body: { sendResponse: true } },
      { method: 'POST', path: '/me/events/standup-1/tentativelyAccept', body: { sendResponse: true } },
    ])
    expect(answers()).toEqual(['tentative', 'tentative'])
  })

  it('answers the series of an occurrence kept with its long series line folded', async () => {
    const series = `AAMk-standup-series-${'x'.repeat(120)}`
    stored[series] = { id: series, responseRequested: true }
    const kept = { ...occurrence(2), ics: `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:standup\r\n${foldLine(`X-DISPATCH-SERIES:${series}`)}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n` }
    await mscal.respond(account, calendar, kept, 'declined')
    expect(written).toEqual([{ method: 'POST', path: `/me/events/${series}/decline`, body: { sendResponse: true } }])
  })

  it('answers without sending a response when the organizer did not request one', async () => {
    stored['standup-series'] = { responseRequested: false }
    for (const answer of ['accepted', 'tentative', 'declined']) await mscal.respond(account, calendar, occurrence(2), answer)
    expect(written.map(({ body }) => body)).toEqual([{ sendResponse: false }, { sendResponse: false }, { sendResponse: false }])
  })

  it('proposes another time for one occurrence', async () => {
    const proposal = { start: '2026-11-06T13:00:00.000Z', end: '2026-11-06T14:00:00.000Z', comment: 'Friday instead?' }
    await mscal.respond(account, calendar, occurrence(2), 'accepted', { proposal })
    await mscal.respond(account, calendar, occurrence(2), 'declined', { proposal: { ...proposal, comment: '' } })
    const time = { start: { dateTime: '2026-11-06T13:00:00.000', timeZone: 'UTC' }, end: { dateTime: '2026-11-06T14:00:00.000', timeZone: 'UTC' } }
    expect(written).toEqual([
      { method: 'POST', path: '/me/events/standup-2/tentativelyAccept', body: { sendResponse: true, proposedNewTime: time, comment: 'Friday instead?' } },
      { method: 'POST', path: '/me/events/standup-2/decline', body: { sendResponse: true, proposedNewTime: time } },
    ])
  })

  it('answers without telling the organizer when asked not to', async () => {
    await mscal.respond(account, calendar, occurrence(2), 'accepted', { tell: false })
    expect(written).toEqual([{ method: 'POST', path: '/me/events/standup-series/accept', body: { sendResponse: false } }])
  })

  it('keeps how a series repeats with each of its occurrences', async () => {
    stored['planning-series'] = { ...weekly(0, { id: 'planning-series', type: 'seriesMaster', subject: 'Planning' }), recurrence: { pattern: { type: 'weekly', interval: 2, daysOfWeek: ['monday', 'thursday'] }, range: { type: 'noEnd', startDate: day(soon) } } }
    occurrences['AAMk-cal'] = [{ id: 'planning-0', type: 'occurrence', seriesMasterId: 'planning-series', start: graphTime(soon), end: graphTime(soon + HOUR) }]
    await calendars.refreshNow()
    const [found] = calendars.between(soon - HOUR, soon + 2 * HOUR)
    expect(reading.event(found.id)).toMatchObject({ summary: 'Planning', repeats: true, repeat: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH' })
  })

  it('makes an event repeat, and changes the rule of a series', async () => {
    await mscal.create(account, calendar, { summary: 'Yoga', start: '2026-11-03T17:00:00.000Z', end: '2026-11-03T18:00:00.000Z', timeZone: 'Europe/Berlin', repeat: 'FREQ=WEEKLY;COUNT=3' })
    expect(written[0].body.recurrence).toEqual({ pattern: { type: 'weekly', interval: 1, daysOfWeek: ['tuesday'], firstDayOfWeek: 'monday' }, range: { type: 'numbered', startDate: '2026-11-03', numberOfOccurrences: 3, recurrenceTimeZone: 'Europe/Berlin' } })
    await mscal.update(account, calendar, occurrence(1), { repeat: 'FREQ=DAILY' }, { which: 'all' })
    expect(written[1]).toEqual({ method: 'PATCH', path: '/me/events/standup-series', body: { recurrence: { pattern: { type: 'daily', interval: 1 }, range: { type: 'noEnd', startDate: day(soon) } } } })
    await mscal.update(account, calendar, occurrence(1), { repeat: null }, { which: 'all' })
    expect(written[2].body).toEqual({ recurrence: null })
    await mscal.update(account, calendar, occurrence(1), { summary: 'Once', repeat: null }, { which: 'one' })
    expect(written[3].body).toEqual({ subject: 'Once' })
  })

  it('changes an occurrence and those after it', async () => {
    instances = [0, 1].map((n) => ({ id: `standup-${n}`, originalStart: new Date(soon + n * 7 * 24 * HOUR).toISOString() }))
    await mscal.update(account, calendar, occurrence(2), { summary: 'Standup, later', start: new Date(soon + 14 * 24 * HOUR + HOUR).toISOString(), end: new Date(soon + 14 * 24 * HOUR + 2 * HOUR).toISOString(), allDay: false }, { which: 'following' })
    expect(written[0]).toMatchObject({
      method: 'POST',
      path: '/me/calendars/AAMk-cal/events',
      body: { subject: 'Standup, later', isAllDay: false, recurrence: { pattern: { type: 'weekly', interval: 1 }, range: { type: 'numbered', startDate: day(soon + 14 * 24 * HOUR + HOUR), numberOfOccurrences: 2 } } },
    })
    expect(written[1]).toEqual({ method: 'PATCH', path: '/me/events/standup-series', body: { recurrence: { pattern: { type: 'weekly', interval: 1 }, range: { type: 'endDate', startDate: day(soon), numberOfOccurrences: 4, endDate: day(soon + 13 * 24 * HOUR) } } } })
    await mscal.remove(account, calendar, occurrence(2), { which: 'following' })
    expect(written[2]).toMatchObject({ method: 'PATCH', path: '/me/events/standup-series', body: { recurrence: { range: { type: 'endDate', endDate: day(soon + 13 * 24 * HOUR) } } } })
    await mscal.remove(account, calendar, occurrence(0), { which: 'following' })
    expect(written[3]).toEqual({ method: 'DELETE', path: '/me/events/standup-series', body: null })
  })

  it('changes and deletes one date of a series made here before it is fetched', async () => {
    instances = [0, 1].map((n) => ({ id: `standup-${n}`, originalStart: new Date(soon + n * 7 * 24 * HOUR).toISOString() }))
    const unfetched = { ...occurrence(1), href: 'standup-series', etag: 'W/"stale"', ics: 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:standup\r\nRRULE:FREQ=WEEKLY;COUNT=4\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' }
    await mscal.update(account, calendar, unfetched, { summary: 'Standup, later' }, { which: 'one' })
    await mscal.remove(account, calendar, unfetched, { which: 'one' })
    expect(written.map((w) => `${w.method} ${w.path}`)).toEqual(['PATCH /me/events/standup-1', 'DELETE /me/events/standup-1'])
    instances = []
    await expect(mscal.remove(account, calendar, unfetched, { which: 'one' })).rejects.toThrow('That event is no longer in the calendar.')
    expect(written).toHaveLength(2)
  })

  it('leaves a series whole when changing an occurrence and those after it fails', async () => {
    instances = []
    const draft = { summary: 'Standup, later' }
    failing = 'POST'
    await expect(mscal.update(account, calendar, occurrence(2), draft, { which: 'following' })).rejects.toThrow('Something went wrong.')
    expect(written.map((w) => w.method)).toEqual(['POST'])
    failing = 'PATCH'
    written = []
    await expect(mscal.update(account, calendar, occurrence(2), draft, { which: 'following' })).rejects.toThrow('Something went wrong.')
    expect(written.map((w) => `${w.method} ${w.path}`)).toEqual(['POST /me/calendars/AAMk-cal/events', 'PATCH /me/events/standup-series', 'DELETE /me/events/made'])
  })

  it('moves the days the series’ pattern picks when the series moves to another day', async () => {
    const series = (pattern, start) => ({ id: 'review-series', start: { dateTime: `${start}T09:00:00.0000000`, timeZone: 'UTC' }, end: { dateTime: `${start}T10:00:00.0000000`, timeZone: 'UTC' }, recurrence: { pattern, range: { type: 'noEnd', startDate: start } } })
    const resource = (key) => ({ href: 'review-1', repeats: true, was: { start: key, end: key }, ics: 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:review\r\nX-DISPATCH-SERIES:review-series\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' })
    stored['review-series'] = series({ type: 'weekly', interval: 1, daysOfWeek: ['monday'], firstDayOfWeek: 'sunday' }, '2026-10-26')
    await mscal.update(account, calendar, resource('2026-11-02T09:00:00.000Z'), { start: '2026-11-03T09:00:00.000Z', end: '2026-11-03T10:00:00.000Z', allDay: false }, { which: 'all' })
    expect(written[0].body.recurrence).toEqual({ pattern: { type: 'weekly', interval: 1, daysOfWeek: ['tuesday'], firstDayOfWeek: 'sunday' }, range: { type: 'noEnd', startDate: '2026-10-27' } })
    stored['review-series'] = series({ type: 'absoluteMonthly', interval: 1, dayOfMonth: 31 }, '2026-10-31')
    await mscal.update(account, calendar, resource('2026-10-31T09:00:00.000Z'), { start: '2026-11-01T09:00:00.000Z', end: '2026-11-01T10:00:00.000Z', allDay: false }, { which: 'all' })
    expect(written[1].body.recurrence.pattern).toEqual({ type: 'absoluteMonthly', interval: 1, dayOfMonth: 1 })
    stored['review-series'] = series({ type: 'relativeMonthly', interval: 1, daysOfWeek: ['friday'], index: 'last' }, '2026-10-30')
    await mscal.update(account, calendar, resource('2026-10-30T09:00:00.000Z'), { start: '2026-11-02T09:00:00.000Z', end: '2026-11-02T10:00:00.000Z', allDay: false }, { which: 'all' })
    expect(written[2].body.recurrence.pattern).toEqual({ type: 'relativeMonthly', interval: 1, daysOfWeek: ['monday'], index: 'first' })
  })

  it('moves a series a day on across the clock change', async () => {
    stored['run-series'] = { id: 'run-series', start: { dateTime: '2026-10-03T08:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-10-03T09:00:00.0000000', timeZone: 'UTC' }, recurrence: { pattern: { type: 'weekly', interval: 1, daysOfWeek: ['saturday'], firstDayOfWeek: 'sunday' }, range: { type: 'noEnd', startDate: '2026-10-03', recurrenceTimeZone: 'W. Europe Standard Time' } } }
    const resource = { href: 'run-1', repeats: true, was: { start: '2026-10-24T08:00:00.000Z', end: '2026-10-24T09:00:00.000Z' }, ics: 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:run\r\nX-DISPATCH-SERIES:run-series\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' }
    await mscal.update(account, calendar, resource, { start: '2026-10-25T09:00:00.000Z', end: '2026-10-25T10:00:00.000Z', allDay: false, timeZone: 'Europe/Berlin' }, { which: 'all' })
    expect(written[0].body).toMatchObject({ start: { dateTime: '2026-10-04T10:00:00', timeZone: 'Europe/Berlin' }, end: { dateTime: '2026-10-04T11:00:00', timeZone: 'Europe/Berlin' } })
  })

  describe.each(['America/New_York', 'Eastern Standard Time'])('a series on Monday evenings in %s', (zone) => {
    const second = { href: 'choir-1', key: '2026-01-13T01:00:00.000Z', repeats: true, was: { start: '2026-01-13T01:00:00.000Z', end: '2026-01-13T02:00:00.000Z' }, ics: 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:choir\r\nX-DISPATCH-SERIES:choir-series\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' }
    beforeEach(() => {
      stored['choir-series'] = {
        id: 'choir-series',
        start: { dateTime: '2026-01-06T01:00:00.0000000', timeZone: 'UTC' },
        end: { dateTime: '2026-01-06T02:00:00.0000000', timeZone: 'UTC' },
        originalStartTimeZone: zone,
        recurrence: { pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday'], firstDayOfWeek: 'sunday' }, range: { type: 'noEnd', startDate: '2026-01-05', recurrenceTimeZone: zone } },
      }
    })

    it('keeps its zone and weekday when moved an hour', async () => {
      await mscal.update(account, calendar, second, { start: '2026-01-13T02:00:00.000Z', end: '2026-01-13T03:00:00.000Z', allDay: false }, { which: 'all' })
      expect(written[0].body).toMatchObject({
        start: { dateTime: '2026-01-05T21:00:00', timeZone: 'America/New_York' },
        end: { dateTime: '2026-01-05T22:00:00', timeZone: 'America/New_York' },
        recurrence: { pattern: { daysOfWeek: ['monday'] }, range: { startDate: '2026-01-05' } },
      })
    })

    it('ends the day before an occurrence deleted with those after it', async () => {
      await mscal.remove(account, calendar, second, { which: 'following' })
      expect(written[0].body.recurrence.range).toMatchObject({ type: 'endDate', endDate: '2026-01-11' })
    })

    it('goes on in its zone from an occurrence changed with those after it', async () => {
      await mscal.update(account, calendar, second, { summary: 'Choir, new' }, { which: 'following' })
      expect(written[0].body).toMatchObject({ start: { dateTime: '2026-01-12T20:00:00', timeZone: 'America/New_York' }, recurrence: { pattern: { daysOfWeek: ['monday'] }, range: { startDate: '2026-01-12' } } })
    })
  })

  it('names an occurrence’s series and keeps its reminder', async () => {
    occurrences['AAMk-cal'] = [weekly(0, { seriesMasterId: 'standup-series', reminderMinutesBeforeStart: 15, isReminderOn: true }), { ...lunch, isReminderOn: false }]
    await calendars.refreshNow()
    const [standup, lunchShown] = calendars.between(soon - HOUR, soon + 24 * HOUR)
    expect(reading.event(standup.id).reminders).toEqual([15])
    expect(reading.event(lunchShown.id).reminders).toEqual([])
  })
})
