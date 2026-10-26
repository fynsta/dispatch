// The backend acting on mail: sending, triage, counts, people and settings, and the events it tells.
import { mail, smtp, schedule, pictures, caller, token, base, broadcast, tell, move, mailAction, scheduleEvents, close, sendHeld, api, events, account, settled, draftAt } from '../test/backend.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveJobs, saveMuted, settings } from './accounts/accounts.js'
import * as feeds from './feeds/feeds.js'
import * as keptHere from './mail/kept.js'
import * as tasks from './tasks/tasks.js'

describe('sending', () => {
  let one
  beforeEach(() => {
    one = account('one@example.com')
  })

  it('sends, and then discards the draft it was saved as', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const { body } = await api('send', { accountId: one.id, saved, to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [] })
    expect(body).toEqual({ messageId: '<chosen@example.com>' })
    expect(smtp.send).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), { to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [], messageId: '<chosen@example.com>' })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
    expect(smtp.send.mock.invocationCallOrder[0]).toBeLessThan(mail.discardDraft.mock.invocationCallOrder[0])
  })

  it('discards the copy a save under way makes, once it has gone', async () => {
    let finish = () => {}
    mail.saveDraft.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const draft = { accountId: one.id, kept: 'k4', to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [] }
    api('drafts', { ...draft, saved })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    const sending = api('send', { ...draft, saved })
    await vi.waitFor(() => expect(smtp.send).toHaveBeenCalled())
    finish({ folder: 'Drafts', uid: 5 })
    expect((await sending).status).toBe(200)
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt({ folder: 'Drafts', uid: 5 }))
    expect(mail.discardDraft).toHaveBeenCalledTimes(1)
  })

  it('discards the copy a save under way makes of a message to send later', async () => {
    let finish = () => {}
    mail.saveDraft.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const draft = { accountId: one.id, kept: 'k5', to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [] }
    api('drafts', { ...draft, saved })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    const scheduling = api('schedule', { draft: { ...draft, saved }, at: '2026-10-25T08:00:00.000Z' })
    await new Promise((r) => setTimeout(r, 50))
    finish({ folder: 'Drafts', uid: 5 })
    expect((await scheduling).status).toBe(200)
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt({ folder: 'Drafts', uid: 5 }))
    expect(mail.discardDraft).toHaveBeenCalledTimes(1)
  })

  it('keeps the draft when sending fails', async () => {
    smtp.send.mockRejectedValue(new Error('Mailbox full'))
    const { status, body } = await api('send', { accountId: one.id, saved: { accountId: one.id, folder: 'Drafts', uid: 4 }, to: 'a@example.com' })
    expect(status).toBe(500)
    expect(body).toEqual({ error: 'Mailbox full' })
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('sends even when the draft cannot be discarded', async () => {
    mail.discardDraft.mockRejectedValue(new Error('gone'))
    const { status } = await api('send', { accountId: one.id, saved: { accountId: one.id, folder: 'Drafts', uid: 4 }, to: 'a@example.com' })
    expect(status).toBe(200)
  })

  it('says whom the server refused, of those a message was sent to', async () => {
    smtp.send.mockResolvedValue(Object.assign(new Error('550 5.1.1 No such mailbox'), { refused: ['bad@example.com'] }))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const { body } = await api('send', { accountId: one.id, saved, to: 'a@example.com, bad@example.com', subject: 'Hi' })
    expect(body).toEqual({ messageId: '<chosen@example.com>', warning: 'Sent, but not to bad@example.com: the server refused them (550 5.1.1 No such mailbox).' })
    expect(schedule.sendLater).not.toHaveBeenCalled()
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
  })

  it('keeps a message to send as soon as its server can be reached, and discards the draft', async () => {
    smtp.send.mockRejectedValue(Object.assign(new Error('getaddrinfo ENOTFOUND smtp.example.com'), { code: 'ENOTFOUND' }))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const { body } = await api('send', { accountId: one.id, saved, to: 'a@example.com', subject: 'Hi', remind: '2026-10-25T08:00:00.000Z' })
    expect(body).toEqual({ queued: true })
    expect(schedule.sendLater).toHaveBeenCalledWith({ accountId: one.id, to: 'a@example.com', subject: 'Hi', remind: '2026-10-25T08:00:00.000Z' }, expect.any(String), { soon: true })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
  })

  it('keeps the draft, rather than send it again once the server answers, when the connection broke while it went', async () => {
    // fetch's own error, as Gmail's or Microsoft's API gives it when it took the whole message and closed before answering.
    smtp.send.mockRejectedValue(new TypeError('fetch failed', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) }))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const { status, body } = await api('send', { accountId: one.id, saved, to: 'a@example.com', subject: 'Hi' })
    expect(status).toBe(500)
    expect(body).toEqual({ error: 'It may or may not have been sent: the connection broke while it was (fetch failed). Look in Sent before sending it again.' })
    expect(schedule.sendLater).not.toHaveBeenCalled()
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('says what waits for servers that cannot be reached', async () => {
    expect((await api('outbox')).body).toEqual({ offline: [], waiting: [] })
    expect(await api('outbox/cancel', { id: 'nothing' })).toEqual({ status: 404, body: { error: 'That is done already.' } })
  })

  it('schedules a message, leaving the saved draft', async () => {
    schedule.sendLater.mockReturnValue('job-7')
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const message = { accountId: one.id, to: 'a@example.com', subject: 'Later', text: 'Hi', attachments: [] }
    const { body } = await api('schedule', { draft: { ...message, saved }, at: '2026-10-22T08:00:00.000Z' })
    expect(body).toEqual({ id: 'job-7' })
    expect(schedule.sendLater).toHaveBeenCalledWith(message, '2026-10-22T08:00:00.000Z')
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
  })

  it('schedules a message that was never saved', async () => {
    schedule.sendLater.mockReturnValue('job-8')
    await api('schedule', { draft: { accountId: one.id, to: 'a@example.com' }, at: '2026-10-22T08:00:00.000Z' })
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('schedules nothing for an account that is gone', async () => {
    const { status, body } = await api('schedule', { draft: { accountId: 'missing', to: 'a@example.com' }, at: '2026-10-22T08:00:00.000Z' })
    expect(status).toBe(500)
    expect(body.error).toBe('That account no longer exists.')
    expect(schedule.sendLater).not.toHaveBeenCalled()
  })

  it.each([['tomorrow'], [''], [null], [1761120000000]])('schedules nothing for %o, which is not a time', async (at) => {
    const { status, body } = await api('schedule', { draft: { accountId: one.id, to: 'a@example.com' }, at })
    expect(status).toBe(400)
    expect(body).toEqual({ error: 'That is not a time.' })
    expect(schedule.sendLater).not.toHaveBeenCalled()
  })

  it('takes a message off the schedule as a draft', async () => {
    schedule.unschedule.mockReturnValue({ accountId: one.id, to: 'a@example.com' })
    expect((await api('unschedule', { id: 'job-7' })).body).toEqual({ accountId: one.id, to: 'a@example.com' })
    expect(schedule.unschedule).toHaveBeenCalledWith('job-7')
  })

  it('holds a message sent with Undo’s seconds for the schedule to send, and answers once it went', async () => {
    const draft = { accountId: one.id, kept: 'k9', saved: { accountId: one.id, folder: 'Drafts', uid: 4 }, to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [] }
    const before = Date.now()
    const { body } = await api('send', { ...draft, id: 'h1', after: 5000 })
    expect(body).toEqual({ messageId: '<chosen@example.com>' })
    expect(schedule.hold).toHaveBeenCalledWith('h1', draft, expect.any(String))
    expect(Date.parse(schedule.hold.mock.calls[0][2]) - before).toBeGreaterThanOrEqual(5000)
    expect(Date.parse(schedule.hold.mock.calls[0][2]) - before).toBeLessThan(6000)
    expect(smtp.send).not.toHaveBeenCalled()
    expect((await api('send', { ...draft, id: 'h2', after: 'soon' })).status).toBe(400)
    // A demo's page, three times as fast, counts its seconds faster.
    vi.stubEnv('DISPATCH_TIME_SCALE', '3')
    await api('send', { ...draft, id: 'h3', after: 6000 })
    vi.unstubAllEnvs()
    expect(Date.parse(schedule.hold.mock.calls[1][2]) - Date.now()).toBeLessThan(2100)
  })

  it('has the schedule send what it held as a message sent at once', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    expect(await sendHeld({ accountId: one.id, saved, to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [] })).toEqual({ messageId: '<chosen@example.com>' })
    expect(smtp.send).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), { to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [], messageId: '<chosen@example.com>' })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
  })

  it('keeps nothing on this Mac of a message held for Undo, which would go to Drafts after a quit', async () => {
    saveJobs([{ id: 'h1', kind: 'send', at: '2026-10-21T10:00:05.000Z', held: true, draft: { accountId: one.id, kept: 'k9', to: 'a@example.com' } }])
    await api('kept', { id: 'k9', draft: { accountId: one.id, to: 'a@example.com' } })
    expect(keptHere.list().map((k) => k.id)).not.toContain('k9')
    saveJobs([])
  })

  it('sends what is held for Undo as Dispatch quits, before logging out', async () => {
    await close()
    expect(schedule.leaving).toHaveBeenCalled()
    expect(schedule.leaving.mock.invocationCallOrder[0]).toBeLessThan(mail.closeAll.mock.invocationCallOrder[0])
  })

  it('says when the message has gone already', async () => {
    const { status, body } = await api('unschedule', { id: 'job-7' })
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'That message has been sent already.' })
  })
})

describe('triage', () => {
  let one
  let two
  beforeEach(() => {
    one = account('one@example.com')
    two = account('two@example.com')
  })

  it('flags messages folder by folder', async () => {
    const items = [
      { accountId: one.id, folder: 'INBOX', uid: 1 },
      { accountId: one.id, folder: 'INBOX', uid: 2 },
      { accountId: one.id, folder: 'Archive', uid: 3 },
      { accountId: two.id, folder: 'INBOX', uid: 4 },
    ]
    await api('flag', { items, flag: 'starred', value: true })
    expect(mail.setFlag.mock.calls.map(([a, ...rest]) => [a.id, ...rest])).toEqual([
      [one.id, 'INBOX', [1, 2], '\\Flagged', true],
      [one.id, 'Archive', [3], '\\Flagged', true],
      [two.id, 'INBOX', [4], '\\Flagged', true],
    ])
    await api('flag', { items: items.slice(0, 1), flag: 'seen', value: false })
    expect(mail.setFlag).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', [1], '\\Seen', false)
  })

  it('moves messages folder by folder, says how to undo it, and has the servers move them behind', async () => {
    const items = [
      { accountId: one.id, folder: 'INBOX', uid: 1, messageId: '<1@x>' },
      { accountId: two.id, folder: 'Trash', uid: 2, messageId: '<2@x>' },
    ]
    const { body } = await api('move', { items, to: 'archive' })
    // Under stand-in UIDs until the servers give theirs, and called off while they wait.
    const waiting = (accountId, to, was, messageId) => ({ accountId, from: 'Archive', to, messages: [{ was, uid: expect.any(Number), messageId }], queued: expect.any(String) })
    expect(body).toEqual({ undo: [waiting(one.id, 'INBOX', 1, '<1@x>'), waiting(two.id, 'Trash', 2, '<2@x>')] })
    await settled()
    expect(mail.move.mock.calls.map(([a, folder, group, to]) => [a.id, folder, group, to])).toEqual([
      [one.id, 'INBOX', [{ uid: 1, messageId: '<1@x>' }], { path: 'Archive' }],
      [two.id, 'Trash', [{ uid: 2, messageId: '<2@x>' }], { path: 'Archive' }],
    ])
    expect(schedule.forget.mock.calls).toEqual([
      [one.id, 'INBOX', [items[0]]],
      [two.id, 'Trash', [items[1]]],
    ])
  })

  it('moves the messages of a conversation the list has not loaded with the ones it has', async () => {
    mail.inConversation.mockResolvedValue([{ uid: 1, messageId: '<a@x>' }, { uid: 3, messageId: '<c@x>' }])
    const items = [{ accountId: one.id, folder: 'INBOX', uid: 3, messageId: '<c@x>' }]
    await api('move', { items, conversations: [{ items, ids: ['<c@x>', '<a@x>'], threadId: null }], to: 'archive' })
    expect(mail.inConversation).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', { threadId: null, ids: ['<c@x>', '<a@x>'] })
    await settled()
    expect(mail.move.mock.calls[0][2].map((m) => m.uid)).toEqual([3, 1])
  })

  it('mutes and snoozes the whole of a conversation too', async () => {
    mail.inConversation.mockResolvedValue([{ uid: 1, messageId: '<a@x>' }, { uid: 3, messageId: '<c@x>' }])
    const thread = { items: [{ accountId: one.id, folder: 'INBOX', uid: 3, messageId: '<c@x>' }], ids: ['<c@x>', '<a@x>'], threadId: null }
    await api('snooze', { threads: [thread], at: '2026-10-22T08:00:00.000Z' })
    expect(schedule.snooze.mock.calls[0][0][0].items.map((i) => i.uid)).toEqual([3, 1])
    await api('mute', { threads: [{ ...thread, subject: 'Budget' }] })
    await settled()
    expect(mail.move.mock.calls.at(-1)[2].map((m) => m.uid)).toEqual([3, 1])
  })

  it('moves messages to a folder by its path', async () => {
    await api('move', { items: [{ accountId: one.id, folder: 'INBOX', uid: 1 }], to: { path: 'Projects' } })
    await settled()
    expect(mail.move.mock.calls[0][3]).toEqual({ path: 'Projects' })
  })

  it('says so when a server refuses a move it answered already', async () => {
    const stream = await events()
    mail.move.mockRejectedValue(new Error('The server would not move the messages.'))
    const { status } = await api('move', { items: [{ accountId: one.id, folder: 'INBOX', uid: 1 }], to: 'trash' })
    expect(status).toBe(200)
    await settled()
    let event
    do event = await stream.next()
    while (event.type !== 'notice')
    expect(event.text).toBe('one@example.com would not do this: Delete a message (The server would not move the messages.).')
    stream.close()
  })

  it('undoes moves, saying where each message is now, and has the servers move them back behind', async () => {
    mail.restore.mockImplementation(async (a) => (a.id === one.id ? [{ was: 1, uid: 20 }] : [{ was: 5, uid: null }]))
    const moves = [
      { accountId: one.id, from: 'Archive', to: 'INBOX', messages: [{ was: 1, uid: 9, messageId: '<1@x>' }] },
      { accountId: two.id, from: 'Snoozed', to: 'Projects', messages: [{ was: 5, uid: 3, messageId: '<5@x>' }] },
    ]
    const { body } = await api('restore', { moves })
    expect(body).toEqual({
      restored: [
        { accountId: one.id, folder: 'INBOX', was: 1, uid: expect.any(Number) },
        { accountId: two.id, folder: 'Projects', was: 5, uid: expect.any(Number) },
      ],
    })
    await settled()
    expect(mail.restore.mock.calls.map(([a, move]) => [a.id, move])).toEqual([
      [one.id, { from: 'Archive', to: 'INBOX', messages: moves[0].messages }],
      [two.id, { from: 'Snoozed', to: 'Projects', messages: moves[1].messages }],
    ])
    expect(schedule.forget.mock.calls).toEqual([
      [one.id, 'Archive', moves[0].messages],
      [two.id, 'Snoozed', moves[1].messages],
    ])
  })

  it('lists what is scheduled', async () => {
    const list = { snoozed: [{ id: 's1', at: '2026-10-22T08:00:00.000Z' }], sends: [] }
    schedule.list.mockReturnValue(list)
    expect((await api('scheduled')).body).toEqual(list)
  })

  it('snoozes conversations until a time and says how to undo it', async () => {
    const undo = [{ accountId: one.id, from: 'Snoozed', to: 'INBOX', messages: [] }]
    schedule.snooze.mockResolvedValue(undo)
    const threads = [{ items: [{ accountId: one.id, folder: 'INBOX', uid: 1 }], ids: ['<1@x>'], threadId: null }]
    expect((await api('snooze', { threads, at: '2026-10-22T08:00:00.000Z' })).body).toEqual({ undo })
    expect(schedule.snooze).toHaveBeenCalledWith(threads, '2026-10-22T08:00:00.000Z')
  })

  it('snoozes nothing until a time that is not one', async () => {
    const { status, body } = await api('snooze', { threads: [], at: 'someday' })
    expect(status).toBe(400)
    expect(body).toEqual({ error: 'That is not a time.' })
    expect(schedule.snooze).not.toHaveBeenCalled()
  })
})

describe('counts, people and settings', () => {
  it('counts unread mail across accounts and tells the dock', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    const three = account('three@example.com')
    mail.unread.mockImplementation(async (a) => {
      if (a.id === three.id) throw new Error('offline')
      return a.id === one.id ? 3 : 4
    })
    // The feeds count apart, once on, and not in the Dock.
    mail.draftCount.mockImplementation(async (a) => {
      if (a.id === three.id) throw new Error('offline')
      return a.id === one.id ? 2 : 0
    })
    // With the conversations each account's drafts answer, which the list marks.
    mail.draftReplies.mockImplementation(async (a) => (a.id === one.id ? [{ threadId: null, ids: ['<lunch@example.com>'] }] : []))
    expect((await api('unread')).body).toEqual({
      total: 7,
      accounts: { [one.id]: 3, [two.id]: 4, [three.id]: 0 },
      splits: {},
      drafts: { [one.id]: 2, [two.id]: 0, [three.id]: 0 },
      replies: { [one.id]: [{ threadId: null, ids: ['<lunch@example.com>'] }], [two.id]: [], [three.id]: [] },
      feeds: {},
    })
    expect(caller.onBadge).toHaveBeenCalledWith('7')
  })

  it('suggests people from every account, the most written to first', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    account('three@example.com')
    mail.contacts.mockImplementation(async (a) => {
      if (a.id === one.id) {
        return [
          { name: '', address: 'carla@example.com', weight: 3 },
          { name: 'Two', address: 'two@example.com', weight: 50 },
        ]
      }
      if (a.id === two.id) {
        return [
          { name: 'Carla Gomez', address: 'carla@example.com', weight: 2 },
          { name: 'Ben', address: 'ben@example.com', weight: 4 },
          { name: 'One', address: 'one@example.com', weight: 90 },
        ]
      }
      throw new Error('offline')
    })
    expect((await api('contacts')).body).toEqual([
      { name: 'Carla Gomez', address: 'carla@example.com', weight: 5 },
      { name: 'Ben', address: 'ben@example.com', weight: 4 },
    ])
  })

  it('keeps the name it knew first', async () => {
    account('one@example.com')
    account('two@example.com')
    mail.contacts.mockResolvedValueOnce([{ name: 'Carla', address: 'carla@example.com', weight: 1 }]).mockResolvedValueOnce([{ name: 'C. Gomez', address: 'carla@example.com', weight: 1 }])
    expect((await api('contacts')).body).toEqual([{ name: 'Carla', address: 'carla@example.com', weight: 2 }])
  })

  it('sends the UI on to the picture Google has for an address, which the browser may keep for an hour', async () => {
    pictures.pictureOf.mockResolvedValue({ url: 'https://lh3.googleusercontent.com/a/anna=s100' })
    const response = await fetch(`${base}/api/picture?address=anna%40example.com&token=${token}`, { redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://lh3.googleusercontent.com/a/anna=s100')
    expect(response.headers.get('cache-control')).toBe('private, max-age=3600')
    expect(pictures.pictureOf).toHaveBeenCalledWith('anna@example.com')
  })

  it('serves the picture Microsoft has for an address itself, as only the account’s token gets it', async () => {
    pictures.pictureOf.mockResolvedValue({ type: 'image/jpeg', data: Buffer.from('jpeg bytes') })
    const response = await fetch(`${base}/api/picture?address=paul%40northwind.test&token=${token}`, { redirect: 'manual' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('cache-control')).toBe('private, max-age=3600')
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('jpeg bytes')
  })

  it('answers 404 for an address without a picture, so the UI keeps the initials', async () => {
    const response = await fetch(`${base}/api/picture?address=ben%40example.com&token=${token}`, { redirect: 'manual' })
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('private, max-age=600')
    expect((await fetch(`${base}/api/picture?token=${token}`)).status).toBe(404)
    expect(pictures.pictureOf).toHaveBeenLastCalledWith('')
  })

  it('reads and merges settings', async () => {
    // The calendar, Tasks and People are on until turned off; AI is off until turned on; dictation is on, and needs an engine picked.
    const on = { feeds: false, calendar: true, tasks: true, people: true, ai: { on: false, provider: null, model: null, quick: null, url: null, style: '', left: [], key: null, ready: false, resolved: { model: null, quick: null }, usage: { input: 0, output: 0, cost: 0, priced: true, models: [] } }, voice: expect.objectContaining({ on: true, engine: null, needs: 'choice', languages: ['en', 'de'] }) }
    expect((await api('settings')).body).toEqual(on)
    expect((await api('settings', { imagesFrom: ['a@example.com'] })).body).toEqual({ imagesFrom: ['a@example.com'], ...on })
    expect((await api('settings', { snippets: [{ name: 'hi', text: 'Hello' }] })).body).toEqual({ imagesFrom: ['a@example.com'], snippets: [{ name: 'hi', text: 'Hello' }], ...on })
    expect(settings()).toEqual({ imagesFrom: ['a@example.com'], snippets: [{ name: 'hi', text: 'Hello' }] })
    expect((await api('settings', { people: false })).body).toMatchObject({ calendar: true, people: false })
  })
})

describe('events', () => {
  it('streams what the server broadcasts', async () => {
    const stream = await events()
    expect(stream.response.headers.get('content-type')).toMatch(/^text\/event-stream/)
    expect(stream.response.headers.get('cache-control')).toBe('no-store')
    broadcast({ type: 'open', id: 'a:INBOX:1' })
    broadcast({ type: 'scheduled' })
    expect(await stream.next()).toEqual({ type: 'open', id: 'a:INBOX:1' })
    expect(await stream.next()).toEqual({ type: 'scheduled' })
    stream.close()
  })

  it('announces new mail to the window, the caller and the schedule, and counts it', async () => {
    const one = account('one@example.com')
    mail.unread.mockResolvedValue(2)
    await api('accounts')
    const [[watched, onNew]] = mail.watch.mock.calls
    expect(watched.id).toBe(one.id)
    const stream = await events()
    const messages = [{ id: `${one.id}:INBOX:5`, parents: [] }]
    onNew(watched, messages)
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(caller.onNewMail).toHaveBeenCalledWith(watched, [{ ...messages[0], preview: '', vip: false }], { sound: true })
    expect(schedule.answered).toHaveBeenCalledWith(watched, messages)
    await vi.waitFor(() => expect(caller.onBadge).toHaveBeenCalledWith('2'))
    stream.close()
  })

  it('tells the window when muted mail has gone to Done, though none stays in the inbox, for the list may show it already', async () => {
    const one = account('one@example.com')
    await api('accounts')
    const [[watched, onNew]] = mail.watch.mock.calls
    saveMuted([{ id: 'm1', accountId: one.id, threadId: null, ids: ['<first@example.com>'], subject: 'Offsite' }])
    const stream = await events()
    const reply = { id: `${one.id}:INBOX:5`, uid: 5, messageId: '<reply@example.com>', parents: ['<first@example.com>'] }
    expect(await onNew(watched, [reply])).toEqual([])
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(mail.move).toHaveBeenCalledWith(watched, 'INBOX', [{ uid: 5, messageId: '<reply@example.com>' }], { role: 'archive' })
    expect(caller.onNewMail).not.toHaveBeenCalled()
    stream.close()
  })

  it('tells of mail that came while the connection was down only if it is recent, not after a night asleep', async () => {
    const one = account('one@example.com')
    await api('accounts')
    const [[watched, onNew]] = mail.watch.mock.calls
    const stream = await events()
    const then = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()
    const messages = [{ id: `${one.id}:INBOX:5`, date: then(3), parents: [] }, { id: `${one.id}:INBOX:6`, date: then(600), parents: [] }]
    onNew(watched, messages, { late: true })
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(caller.onNewMail).toHaveBeenCalledWith(watched, [{ ...messages[0], preview: '', vip: false }], { sound: true })
    stream.close()
  })

  it('does not tell of mail that arrived read, though it is announced to the window and the schedule', async () => {
    const one = account('one@example.com')
    await api('accounts')
    const [[watched, onNew]] = mail.watch.mock.calls
    const stream = await events()
    const messages = [{ id: `${one.id}:INBOX:5`, seen: true, parents: [] }, { id: `${one.id}:INBOX:6`, seen: false, parents: [] }]
    onNew(watched, messages)
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(caller.onNewMail).toHaveBeenCalledWith(watched, [{ ...messages[1], preview: '', vip: false }], { sound: true })
    expect(schedule.answered).toHaveBeenCalledWith(watched, messages)
    stream.close()
  })

  it('tells the caller of new mail only as Settings → Notifications say, and shows the Dock’s badge as General says', async () => {
    const one = account('one@example.com')
    mail.unread.mockResolvedValue(3)
    await api('accounts')
    const [[watched, onNew]] = mail.watch.mock.calls
    const messages = [{ id: `${one.id}:INBOX:5`, from: { address: 'anna@example.com' }, parents: [] }]
    await api('settings', { notifications: { left: [one.id] }, badge: 'dot' })
    await vi.waitFor(() => expect(caller.onBadge).toHaveBeenCalledWith('•'))
    const stream = await events()
    onNew(watched, messages)
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    await api('settings', { notifications: { sound: false } })
    onNew(watched, messages)
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(caller.onNewMail).toHaveBeenCalledTimes(1)
    expect(caller.onNewMail).toHaveBeenCalledWith(watched, [{ ...messages[0], preview: '', vip: false }], { sound: false })
    stream.close()
  })

  it('tells of a VIP’s mail always, with a preview unless it is hidden', async () => {
    const one = account('one@example.com')
    mail.unread.mockResolvedValue(1)
    await api('accounts')
    const [[watched, onNew]] = mail.watch.mock.calls
    const anna = { id: `${one.id}:INBOX:5`, uid: 5, from: { address: 'Anna@example.com' }, snippet: 'Shall we   try the new place?', parents: [] }
    const shop = { id: `${one.id}:INBOX:6`, uid: 6, from: { address: 'news@shop.example' }, snippet: 'Sale', parents: [] }
    await api('settings', { notifications: { from: 'vips', vips: ['anna@example.com'] } })
    await onNew(watched, [anna, shop])
    expect(caller.onNewMail).toHaveBeenLastCalledWith(watched, [{ ...anna, preview: 'Shall we try the new place?', vip: true }], { sound: true })
    await api('settings', { notifications: { left: [one.id], preview: false, vips: ['anna@example.com'] } })
    await onNew(watched, [anna, shop])
    expect(caller.onNewMail).toHaveBeenLastCalledWith(watched, [{ ...anna, preview: '', vip: true }], { sound: true })
  })

  it('takes a notification back once its message is read or leaves the inbox, and does what its buttons do', async () => {
    const one = account('one@example.com')
    mail.unread.mockResolvedValue(3)
    await api('accounts')
    const [[watched, onNew]] = mail.watch.mock.calls
    const item = (uid) => ({ accountId: one.id, folder: 'INBOX', uid, messageId: `<${uid}@x>` })
    await onNew(watched, [5, 6, 7, 8].map((uid) => ({ id: `${one.id}:INBOX:${uid}`, ...item(uid), from: { address: 'anna@example.com' }, parents: [] })))
    // Marked unread, or another message read, it stays.
    await api('flag', { items: [item(5)], flag: 'seen', value: false })
    await api('flag', { items: [item(9)], flag: 'seen', value: true })
    expect(caller.onRead).not.toHaveBeenCalled()
    await api('flag', { items: [item(5)], flag: 'seen', value: true })
    expect(caller.onRead.mock.calls).toEqual([[one.id, 5]])
    await api('move', { items: [item(6)], to: 'archive' })
    expect(caller.onRead).toHaveBeenLastCalledWith(one.id, 6)
    await mailAction(item(7), 'delete')
    await settled()
    expect(mail.move).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', [{ uid: 7, messageId: '<7@x>' }], { path: 'Trash' })
    expect(caller.onRead).toHaveBeenLastCalledWith(one.id, 7)
    await mailAction({ ...item(8), threadId: 't8' }, 'snooze')
    expect(schedule.snooze).toHaveBeenCalledWith([{ items: [item(8)], ids: ['<8@x>'], threadId: 't8' }], expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:00:00\.000Z$/))
    expect(caller.onRead).toHaveBeenLastCalledWith(one.id, 8)
    expect(caller.onRead).toHaveBeenCalledTimes(4)
  })

  it('passes on the schedule’s news, and its alerts to the caller', async () => {
    account('one@example.com')
    mail.unread.mockResolvedValue(1)
    const stream = await events()
    scheduleEvents({ type: 'notice', text: 'Sent “Hi”' })
    expect(await stream.next()).toEqual({ type: 'notice', text: 'Sent “Hi”' })
    expect(caller.onAlert).not.toHaveBeenCalled()
    scheduleEvents({ type: 'notice', text: '“Hi” was not sent', alert: true })
    expect(await stream.next()).toEqual({ type: 'notice', text: '“Hi” was not sent', alert: true })
    expect(caller.onAlert).toHaveBeenCalledWith('“Hi” was not sent')
    expect(caller.onBadge).not.toHaveBeenCalled()
    scheduleEvents({ type: 'mail', accountId: 'a1' })
    expect(await stream.next()).toEqual({ type: 'mail', accountId: 'a1' })
    await vi.waitFor(() => expect(caller.onBadge).toHaveBeenCalledWith('1'))
    stream.close()
  })

  it('holds what it is told for a window that is not listening yet', async () => {
    // The streams of the tests before have gone.
    await new Promise((resolve) => setTimeout(resolve, 50))
    tell({ type: 'mailto', url: 'mailto:anna@example.com' })
    tell({ type: 'command', id: 'compose' })
    const stream = await events()
    expect(await stream.next()).toEqual({ type: 'mailto', url: 'mailto:anna@example.com' })
    expect(await stream.next()).toEqual({ type: 'command', id: 'compose' })
    tell({ type: 'command', id: 'search' })
    expect(await stream.next()).toEqual({ type: 'command', id: 'search' })
    stream.close()
    await new Promise((resolve) => setTimeout(resolve, 50))
    // Told once: a window opened later does not hear it again.
    tell({ type: 'command', id: 'shortcuts' })
    const again = await events()
    expect(await again.next()).toEqual({ type: 'command', id: 'shortcuts' })
    again.close()
  })

  it('stops writing to a window that has gone', async () => {
    const stream = await events()
    stream.close()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(() => broadcast({ type: 'scheduled' })).not.toThrow()
  })
})
