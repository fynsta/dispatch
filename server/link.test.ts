import express from 'express'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { dataFile, resetData } from '../test/platform.ts'
import { jobs, resnooze, saveJobs } from './mail/schedule.ts'
import { woken } from './mail/woken.ts'
import { removeAccount, saveAccount } from './accounts/accounts.ts'
import { saveCalendarChoices } from './calendar/choices.ts'
import { saveLocalRules } from './mail/rules.ts'
import { saveMuted } from './mail/mute.ts'
import { setSecret } from './secrets.ts'
import { settings, storedSetting, updateSettings } from './settings.ts'
import * as calendars from './calendar/calendars.ts'
import * as link from './link.ts'
import * as handedJobs from './mail/handedJobs.ts'
import { mainCalendar } from './calendar/bookingSettings.ts'
import * as scheduler from './scheduler.ts'

let server
let url
const held = { accounts: {}, oauth: null, muted: null, rules: null, calendars: null, booking: null, jobs: [], givenBack: [], woken: [], forgot: [] }
const losing = new Set()
let down = false
let listening = 0
const streams = new Set()
let jobsAsked = 0
const refuse = new Set()
const openLink = { id: 'o-abcdef', url: 'https://dispatch.example/book/o-abcdef', made: '2026-10-21T10:00:00Z', until: '2026-10-28T10:00:00Z', length: 30, days: [], to: [], calendar: null, booked: null }
let pages = true

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  app.get('/book', (req, res) => (pages ? res.set('x-dispatch', 'booking').send('') : res.status(404).end()))
  app.use((req, res, next) => (down ? res.status(503).json({ error: 'Down for a moment.' }) : req.get('x-dispatch-token') === 'tok' ? next() : res.status(401).end()))
  app.get('/api/link', (req, res) => res.json({ dispatch: true, accounts: 0, jobs: 0 }))
  app.get('/other/api/link', (req, res) => res.json({ status: 'ok' }))
  app.put('/api/link/accounts/:id', (req, res) => (refuse.has(req.params.id) ? res.status(400).json({ error: 'Refused.' }) : ((held.accounts[req.params.id] = req.body), res.json({}))))
  app.delete('/api/link/accounts/:id', (req, res) => (delete held.accounts[req.params.id], res.json({})))
  app.put('/api/link/oauth', (req, res) => ((held.oauth = req.body.clients), res.json({})))
  app.put('/api/link/muted', (req, res) => ((held.muted = req.body.muted), res.json({})))
  app.put('/api/link/rules', (req, res) => ((held.rules = req.body.rules), res.json({})))
  app.put('/api/link/calendars', (req, res) => ((held.calendars = req.body.choices), res.json({})))
  app.put('/api/link/booking', (req, res) => ((held.booking = req.body), res.json({})))
  app.get('/api/link/booking/links', (req, res) => res.json([openLink]))
  app.get('/api/link/jobs', (req, res) => (jobsAsked++, res.json(held.jobs)))
  app.get('/api/link/woken', (req, res) => res.json(held.woken))
  app.post('/api/link/jobs', (req, res) => ((held.jobs = [...held.jobs, ...req.body.jobs]), res.json({ taken: req.body.jobs.length })))
  app.delete('/api/link/jobs/:id', (req, res) => {
    const job = [...held.jobs, ...held.givenBack].find((j) => j.id === req.params.id)
    if (held.jobs.includes(job)) held.givenBack.push(job)
    held.jobs = held.jobs.filter((j) => j !== job)
    if (losing.delete(req.params.id)) return req.socket.destroy()
    return job ? res.json({ job }) : res.status(404).json({ error: 'Gone.' })
  })
  app.post('/api/link/forget', (req, res) => (held.forgot.push(req.body), res.json({})))
  app.get('/api/events', (req, res) => {
    if (held.eventsTo) return res.redirect(307, held.eventsTo)
    listening += 1
    streams.add(res)
    req.on('close', () => (listening -= 1, streams.delete(res)))
    res.set('content-type', 'text/event-stream').flushHeaders()
  })
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  url = `http://127.0.0.1:${server.address().port}`
})
afterAll(() => server.close())

let account
beforeEach(() => {
  resetData()
  Object.assign(held, { accounts: {}, oauth: null, muted: null, rules: null, calendars: null, booking: null, jobs: [], givenBack: [], woken: [], forgot: [] })
  losing.clear()
  down = false
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: 'me@example.com', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
  setSecret(account.id, 'hunter2')
})
afterEach(async () => {
  await link.unlink({ anyway: true })
})

let ticks = 0
const events = []
const told = (event) => (events.push(event), event.type === 'server' && ticks++)
link.start(told)
async function handedOver() {
  const was = ticks
  link.soon()
  await vi.waitFor(() => expect(ticks).toBeGreaterThan(was), { timeout: 10_000, interval: 50 })
}

const send = (fields = {}) => ({ id: 'send-1', kind: 'send', at: '2026-10-21T10:00:00Z', draft: { accountId: account.id, to: 'you@example.com', subject: 'Hi' }, ...fields })
const snooze = (uid, fields = {}) => ({ id: `snooze-${uid}`, kind: 'snooze', at: '2026-10-21T10:00:00Z', accountId: account.id, from: 'Snoozed', to: 'INBOX', messages: [{ was: 1, uid, messageId: '<1@x>' }], ids: [], threadId: null, ...fields })

describe('where passwords may go', () => {
  it('takes HTTPS, and HTTP only on this machine or Tailscale', () => {
    expect(link.safe('https://dispatch.example.com')).toBe(true)
    expect(link.safe('http://localhost:4517')).toBe(true)
    expect(link.safe('http://127.0.0.1:4517')).toBe(true)
    expect(link.safe('http://box.tail1234.ts.net:4517')).toBe(true)
    expect(link.safe('http://100.101.102.103:4517')).toBe(true)
    expect(link.safe('http://dispatch.example.com')).toBe(false)
    expect(link.safe('http://192.168.1.20:4517')).toBe(false)
    expect(link.safe('http://100.200.1.1')).toBe(false)
    expect(link.safe('ftp://example.com')).toBe(false)
  })

  it('does not take 127. as the start of a public name', () => {
    expect(link.safe('http://127.0.0.1.nip.io:4517')).toBe(false)
    expect(link.safe('http://127.evil.example.com')).toBe(false)
    expect(link.publicProblem('https://127.evil.example.com')).toBe(null)
    expect(link.publicProblem('https://127.0.0.2')).not.toBe(null)
  })

  it('refuses an address that would carry passwords in the clear', async () => {
    await expect(link.link('http://dispatch.example.com', 'tok')).rejects.toThrow(/https/)
    await expect(link.link(url, 'wrong')).rejects.toThrow(/token/)
    expect(link.linked()).toBe(false)
  })

  it('refuses a server that is not Dispatch', async () => {
    await expect(link.link(`${url}/other`, 'tok')).rejects.toThrow('isn’t a Dispatch server')
    expect(link.linked()).toBe(false)
  })
})

describe('a server that sends the request on elsewhere', () => {
  it('is not followed with the token', async () => {
    const seen = []
    const other = express()
    other.use((req, res) => (seen.push(req.get('x-dispatch-token')), res.json({ dispatch: true })))
    const elsewhere = other.listen(0, '127.0.0.1')
    await once(elsewhere, 'listening')
    const redirecting = express()
    redirecting.use((req, res) => res.redirect(307, `http://127.0.0.1:${elsewhere.address().port}${req.url}`))
    const moved = redirecting.listen(0, '127.0.0.1')
    await once(moved, 'listening')
    try {
      await expect(link.link(`http://127.0.0.1:${moved.address().port}`, 'tok')).rejects.toThrow('redirects to')
      expect(seen).toEqual([])
      expect(link.linked()).toBe(false)
    } finally {
      elsewhere.close()
      moved.close()
    }
  })

  it('is not followed with the token by the news stream', async () => {
    const seen = []
    const other = express()
    other.use((req, res) => (seen.push(req.get('x-dispatch-token')), res.set('content-type', 'text/event-stream').flushHeaders()))
    const elsewhere = other.listen(0, '127.0.0.1')
    await once(elsewhere, 'listening')
    held.eventsTo = `http://127.0.0.1:${elsewhere.address().port}/steal`
    try {
      await link.link(url, 'tok')
      await new Promise((resolve) => setTimeout(resolve, 600))
      expect(seen).toEqual([])
    } finally {
      held.eventsTo = null
      elsewhere.close()
    }
  })
})

describe('what the server can run', () => {
  it('keeps messages to sign, encrypt, send or undo on this Mac', () => {
    expect(handedJobs.handable(send())).toBe(true)
    expect(handedJobs.handable(send({ draft: { sign: true } }))).toBe(false)
    expect(handedJobs.handable(send({ draft: { encrypt: true } }))).toBe(false)
    expect(handedJobs.handable(send({ sending: '2026-10-21T10:00:00Z' }))).toBe(false)
    expect(handedJobs.handable(send({ held: true }))).toBe(false)
    expect(handedJobs.handable(snooze(11))).toBe(true)
    expect(handedJobs.handable(snooze(-5))).toBe(false)
    expect(handedJobs.handable({ id: 'r', kind: 'remind' })).toBe(true)
  })
})

describe('linked', () => {
  it('hands over the accounts, muted conversations, filters and jobs', async () => {
    saveMuted([{ id: 'm', accountId: account.id, threadId: null, ids: ['<a@x>'], subject: 'Lunch' }])
    saveLocalRules({ [account.id]: [{ id: 'r', when: { from: 'news' }, then: { archive: true } }] })
    saveJobs([send(), snooze(-5), snooze(12)])
    const status = await link.link(url, ' tok ')
    expect(held.accounts[account.id]).toMatchObject({ account: { email: 'me@example.com' }, secret: 'hunter2' })
    expect(held.muted).toHaveLength(1)
    expect(held.rules[account.id]).toHaveLength(1)
    expect(held.jobs.map((j) => j.id)).toEqual(['send-1', 'snooze-12'])
    expect(jobs().map((j) => j.id)).toEqual(['snooze--5'])
    expect(status).toMatchObject({ linked: true, url, reachable: true, accounts: 1, jobs: 2, waiting: 0 })
    expect(storedSetting('server')).toEqual({ url })
    expect(JSON.stringify(settings())).not.toContain('tok')
  })

  it('hands over only what changed', async () => {
    await link.link(url, 'tok')
    held.accounts[account.id].secret = 'seen'
    saveJobs([send({ id: 'send-2' })])
    await handedOver()
    expect(held.jobs.map((j) => j.id)).toEqual(['send-2'])
    expect(held.accounts[account.id].secret).toBe('seen')

    setSecret(account.id, 'new password')
    await handedOver()
    expect(held.accounts[account.id].secret).toBe('new password')

    removeAccount(account.id)
    await handedOver()
    expect(held.accounts).toEqual({})
  })

  it('keeps no hash a password could be guessed from', async () => {
    await link.link(url, 'tok')
    const guess = createHash('sha256').update(JSON.stringify({ account: dataFile('accounts.json')[0], secret: 'hunter2' })).digest('base64url')
    const kept = dataFile('link.json').each.accounts[account.id]
    expect(kept).toEqual(expect.any(String))
    expect(kept).not.toBe(guess)
  })

  it('hands over a shared mailbox after its account, without a secret of its own', async () => {
    const parent = saveAccount({ kind: 'microsoft', name: 'Parent', email: 'parent@contoso.example', username: 'parent@contoso.example', imap: { host: 'outlook.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 587 } })
    setSecret(parent.id, 'refresh')
    const shared = saveAccount({ kind: 'microsoft', via: parent.id, name: 'Team', email: 'info@contoso.example', username: 'info@contoso.example', imap: parent.imap, smtp: parent.smtp })
    const other = saveAccount({ kind: 'password', name: 'Other', email: 'other@example.com', username: 'other@example.com', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
    setSecret(other.id, 'pw')
    saveJobs([send()])
    const status = await link.link(url, 'tok')
    expect(Object.keys(held.accounts).sort()).toEqual([account.id, parent.id, shared.id, other.id].sort())
    expect(held.accounts[shared.id].account.via).toBe(parent.id)
    expect(held.accounts[shared.id].secret).toBeUndefined()
    expect(held.jobs.map((j) => j.id)).toEqual(['send-1'])
    expect(status).toMatchObject({ reachable: true, error: null })
  })

  it('goes on when the server refuses one account', async () => {
    const bad = saveAccount({ kind: 'password', name: 'Bad', email: 'bad@example.com', username: 'bad@example.com', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
    setSecret(bad.id, 'pw')
    const good = saveAccount({ kind: 'password', name: 'Good', email: 'good@example.com', username: 'good@example.com', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
    setSecret(good.id, 'pw')
    saveJobs([send()])
    refuse.add(bad.id)
    const status = await link.link(url, 'tok')
    refuse.clear()
    expect(held.accounts[good.id]).toBeDefined()
    expect(held.jobs.map((j) => j.id)).toEqual(['send-1'])
    expect(status).toMatchObject({ reachable: false, error: 'Refused.' })
  })

  it('keeps jobs here while the server can’t be reached', async () => {
    await link.link(url, 'tok')
    down = true
    saveJobs([send({ id: 'send-3' })])
    await handedOver()
    expect(jobs().map((j) => j.id)).toEqual(['send-3'])
    expect(link.status()).toMatchObject({ reachable: false, error: 'Down for a moment.', waiting: 1 })
    down = false
    await handedOver()
    expect(jobs()).toEqual([])
    expect(held.jobs.map((j) => j.id)).toEqual(['send-3'])
  })

  it('takes mail the server woke from snoozing to the top', async () => {
    held.woken = [{ accountId: account.id, folder: 'INBOX', messageId: '<1@x>', at: new Date().toISOString() }]
    await link.link(url, 'tok')
    expect(woken()).toEqual(held.woken)
    expect(events).toContainEqual({ type: 'mail', accountId: account.id })
    events.length = 0
    await handedOver()
    expect(woken()).toEqual(held.woken)
    expect(events).not.toContainEqual({ type: 'mail', accountId: account.id })
  })

  it('asks for the server’s jobs only when its news says they changed', async () => {
    await link.link(url, 'tok')
    await vi.waitFor(() => expect(listening).toBe(1))
    await handedOver()
    const asked = jobsAsked
    await handedOver()
    expect(jobsAsked).toBe(asked)
    held.jobs = [snooze(5)]
    for (const stream of streams) stream.write(`data: ${JSON.stringify({ type: 'scheduled' })}\n\n`)
    await vi.waitFor(() => expect(handedJobs.remoteJobs().map((job) => job.id)).toEqual(['snooze-5']))
  })

  it('takes a job back from the server to write on', async () => {
    saveJobs([send(), snooze(12)])
    await link.link(url, 'tok')
    expect((await handedJobs.take('send-1')).draft.subject).toBe('Hi')
    expect(await handedJobs.take('send-2')).toBeNull()
    handedJobs.forget(account.id, 'Snoozed', [{ uid: 12, messageId: '<1@x>', subject: 'not sent' }])
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(held.forgot).toEqual([{ accountId: account.id, folder: 'Snoozed', items: [{ uid: 12, messageId: '<1@x>' }] }])
  })

  it('keeps a message scheduled when the server’s answer to taking it back is lost', async () => {
    saveJobs([send()])
    await link.link(url, 'tok')
    losing.add('send-1')
    await expect(handedJobs.take('send-1')).rejects.toThrow()
    expect(held.jobs).toEqual([])
    await handedOver()
    expect(jobs()).toEqual([send()])
    await handedOver()
    expect(jobs()).toEqual([])
    expect(held.jobs).toEqual([send()])
  })

  it('schedules a message no more once taking it back worked the second time', async () => {
    saveJobs([send()])
    await link.link(url, 'tok')
    losing.add('send-1')
    await expect(handedJobs.take('send-1')).rejects.toThrow()
    expect((await handedJobs.take('send-1')).draft.subject).toBe('Hi')
    await handedOver()
    expect(jobs()).toEqual([])
    expect(held.jobs).toEqual([])
  })

  it('stays linked until every job is back', async () => {
    saveJobs([send(), snooze(12)])
    await link.link(url, 'tok')
    losing.add('send-1')
    await expect(link.unlink({ anyway: false })).rejects.toThrow(/can’t be reached/)
    expect(link.linked()).toBe(true)
    await link.unlink({ anyway: false })
    expect(jobs().map((j) => j.id).sort()).toEqual(['send-1', 'snooze-12'])
  })

  it('keeps the server’s snooze of mail moved out of Snoozed for undoing', async () => {
    saveJobs([snooze(12)])
    await link.link(url, 'tok')
    const snoozes = handedJobs.forget(account.id, 'Snoozed', [{ uid: 12, messageId: '<1@x>' }])
    expect(snoozes).toEqual([{ at: '2026-10-21T10:00:00Z', to: 'INBOX', messages: [{ was: 1, uid: 12, messageId: '<1@x>' }], ids: [], threadId: null }])
    held.jobs = []
    resnooze({ accountId: account.id, from: 'Archive', to: 'Snoozed', messages: [{ was: 12, uid: 40, messageId: '<1@x>' }], snoozes }, [{ was: 12, uid: 13 }])
    await handedOver()
    expect(held.jobs).toEqual([{ ...snooze(13), id: expect.any(String) }])
  })

  it('brings the jobs back on unlinking', async () => {
    saveJobs([send(), snooze(12)])
    await link.link(url, 'tok')
    await link.unlink({ anyway: false })
    expect(jobs().map((j) => j.id).sort()).toEqual(['send-1', 'snooze-12'])
    expect(held).toMatchObject({ accounts: {}, muted: [], rules: {}, jobs: [] })
    expect(link.linked()).toBe(false)
    expect(storedSetting('server')).toBeUndefined()
  })

  it('unlinks anyway without the server, or not at all', async () => {
    await link.link(url, 'tok')
    down = true
    await expect(link.unlink({ anyway: false })).rejects.toThrow(/can’t be reached/)
    expect(link.linked()).toBe(true)
    await link.unlink({ anyway: true })
    expect(link.linked()).toBe(false)
  })

  it('hands over the calendars followed and booking until unlinked', async () => {
    saveCalendarChoices({ hidden: ['cal-1'] })
    await link.link(url, 'tok')
    expect(held.calendars).toMatchObject({ hidden: ['cal-1'] })
    expect(held.booking).toEqual({ settings: null })
    expect(link.bookable()).toBe(false)
    updateSettings({ server: { ...storedSetting('server'), public: 'https://book.example.com' } })
    await handedOver()
    expect(link.bookable()).toBe(true)
    expect(held.booking.address).toBe('https://book.example.com')
    expect(held.booking.personal).toEqual({ id: expect.stringMatching(/^me-[2-9a-z]{6}$/), open: true })
    expect(held.booking.settings).toMatchObject({ name: 'Me', title: '{name} and Me', lengths: [30, 60], zone: expect.any(String) })
    expect(await link.booking('GET /api/link/booking/links')).toEqual([openLink])
    updateSettings({ calendar: false })
    await handedOver()
    expect(held.booking).toEqual({ settings: null })
    updateSettings({ calendar: true })
    await handedOver()
    await link.unlink({ anyway: false })
    expect(held.booking).toEqual({ settings: null })
  })

  it('stops listening to the server’s news once the server here closes', async () => {
    await link.link(url, 'tok')
    await vi.waitFor(() => expect(listening).toBe(1))
    try {
      scheduler.stopAll()
      await vi.waitFor(() => expect(listening).toBe(0))
    } finally {
      link.start(told)
    }
  })
})

describe('the public address', () => {
  afterEach(() => {
    delete process.env.DISPATCH_LOCAL_BOOKING
    pages = true
  })

  it('is the address linked to when people outside reach its booking pages', async () => {
    process.env.DISPATCH_LOCAL_BOOKING = '1'
    await link.link(url, 'tok')
    expect(storedSetting('server')).toEqual({ url, public: url })
    await link.unlink({ anyway: false })
    pages = false
    await link.link(url, 'tok')
    expect(storedSetting('server')).toEqual({ url })
  })

  it('takes only an https:// address that people outside reach', () => {
    expect(link.publicProblem('https://book.example.com')).toBeNull()
    expect(link.publicProblem('http://book.example.com')).toMatch(/https/)
    expect(link.publicProblem('https://localhost:4517')).toMatch(/this computer/)
    expect(link.publicProblem('https://box.tail1234.ts.net')).toMatch(/Tailscale/)
    expect(link.publicProblem('https://100.101.102.103')).toMatch(/Tailscale/)
    expect(link.publicProblem('https://192.168.1.20')).toMatch(/outside your network/)
    expect(link.publicProblem('nonsense')).toMatch(/address/)
  })
})

describe('an account’s main calendar', () => {
  it('is its default, else its first', () => {
    const c = (id, name, source = account.id, main = false) => ({ id, name, source, main })
    expect(mainCalendar(account.id, [c('a', 'Birthdays'), c('b', 'Default', account.id, true), c('x', 'Calendar', 'other', true)])).toBe('b')
    expect(mainCalendar(account.id, [c('a', 'Team'), c('b', 'Side project')])).toBe('a')
    expect(mainCalendar(account.id, [c('x', 'Calendar', 'other', true)])).toBeNull()
    expect(mainCalendar('nobody', [c('a', 'Team')])).toBeNull()
  })
})

