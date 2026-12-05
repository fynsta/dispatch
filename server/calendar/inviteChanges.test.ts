import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resetData } from '../../test/platform.ts'
import * as cache from '../mail/cache.ts'
import { inviteChanges, inviteChangesFor, keepInviteOf, meetingOver } from './inviteChanges.ts'

const at = { five: '2026-11-10T16:00:00.000Z', half: '2026-11-10T16:30:00.000Z', six: '2026-11-10T17:00:00.000Z', halfSix: '2026-11-10T17:30:00.000Z' }
const said = (id: string, sent: string, sequence: number, { start = at.five, end = at.half, location = 'Room 4', cancelled = false } = {}) => ({
  mail: { messageId: id, accountId: 'a1', subject: id, from: 'Markus Walter', date: sent },
  address: 'markus@example.com',
  sent,
  meeting: 'call@google.com ',
  sequence,
  start,
  end,
  location,
  cancelled,
})
const invitation = said('invitation', '2026-11-04T10:00:00.000Z', 0)
const moved = said('moved', '2026-11-04T20:29:00.000Z', 1, { start: at.six, end: at.halfSix })

describe('what became of the meeting an invitation sets, as the other mail about it says', () => {
  it('says where a later invitation moved it', () => {
    expect(inviteChangesFor(invitation, [moved])).toEqual({ change: { mail: moved.mail, start: at.six, end: at.halfSix, location: 'Room 4' } })
    expect(inviteChangesFor(moved, [invitation])).toEqual({ was: { mail: invitation.mail, start: at.five, end: at.half, location: 'Room 4' } })
  })

  it('goes by the organizer’s numbering rather than when the mail came', () => {
    const late = { ...invitation, sent: '2026-11-05T08:00:00.000Z' }
    expect(inviteChangesFor(late, [moved]).change?.mail).toBe(moved.mail)
  })

  it('says nothing where the later mail keeps the time and place', () => {
    expect(inviteChangesFor(invitation, [said('described', '2026-11-04T12:00:00.000Z', 1)])).toEqual({})
  })

  it('takes the latest version, which may have moved it back', () => {
    const back = said('back', '2026-11-05T09:00:00.000Z', 2)
    expect(inviteChangesFor(invitation, [moved, back])).toEqual({})
    expect(inviteChangesFor(back, [invitation, moved]).was?.mail).toBe(moved.mail)
  })

  it('says how it repeated before this mail changed that', () => {
    const weekly = { ...invitation, repeat: 'FREQ=WEEKLY' }
    const ended = { ...said('ended', '2026-11-05T09:00:00.000Z', 1), repeat: 'FREQ=WEEKLY;UNTIL=20261110T160000Z' }
    expect(inviteChangesFor(ended, [weekly]).was).toMatchObject({ mail: weekly.mail, repeat: 'FREQ=WEEKLY' })
    expect(inviteChangesFor(weekly, [ended]).change).toMatchObject({ mail: ended.mail, repeat: 'FREQ=WEEKLY;UNTIL=20261110T160000Z' })
    expect(inviteChangesFor(ended, [invitation])).toEqual({})
  })

  it('sees one rule however a mail writes it', () => {
    const saturday = { start: '2026-10-10T11:00:00.000Z', end: '2026-10-10T12:00:00.000Z' }
    const byGraph = { ...said('graph', '2026-10-10T02:45:31.000Z', 0, saturday), repeat: 'FREQ=WEEKLY;INTERVAL=4;WKST=MO;UNTIL=20261010' }
    const byCalendar = { ...said('ics', '2026-12-03T18:12:46.000Z', 2, saturday), repeat: 'FREQ=WEEKLY;UNTIL=20261010T110000Z;INTERVAL=4;BYDAY=SA;WKST=MO' }
    expect(inviteChangesFor(byCalendar, [byGraph])).toEqual({})
    expect(inviteChangesFor(byCalendar, [{ ...byGraph, repeat: 'FREQ=WEEKLY;INTERVAL=4;WKST=MO;UNTIL=20270303' }]).was).toMatchObject({ repeat: 'FREQ=WEEKLY;INTERVAL=4;WKST=MO;UNTIL=20270303' })
  })

  it('says a later mail called it off', () => {
    const off = said('off', '2026-11-06T09:00:00.000Z', 2, { cancelled: true })
    expect(inviteChangesFor(invitation, [moved, off]).change).toMatchObject({ mail: off.mail, cancelled: true })
  })
})

describe('what became of an invitation’s meeting, from the copy of mail', () => {
  beforeEach(() => {
    resetData()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-invite-changes-')))
  })
  afterEach(() => cache.close())

  const message = (uid: number, messageId: string, date: string, subject: string) => ({ uid, messageId, date, subject, body: null, seen: true, from: { name: 'Markus Walter', address: 'markus@example.com' }, to: [] })
  const read = (sequence: number, start: string, end: string) => ({ method: 'REQUEST', uid: 'call@google.com', start, end, location: '', cancelled: false, sequence })

  it('knows the other mail once it has been read', () => {
    cache.put('a1', 'INBOX', [
      message(1, '<invitation@google.com>', '2026-11-04T10:00:00.000Z', 'Invitation: Call'),
      message(2, '<updated@google.com>', '2026-11-04T20:29:00.000Z', 'Updated invitation: Call'),
    ])
    const first = { messageId: '<invitation@google.com>', sent: new Date('2026-11-04T10:00:00.000Z') }
    expect(inviteChanges('a1', first, read(0, at.five, at.half))).toEqual({})
    expect(inviteChanges('a1', { messageId: '<updated@google.com>', sent: new Date('2026-11-04T20:29:00.000Z') }, read(1, at.six, at.halfSix)).was).toMatchObject({ start: at.five, mail: { subject: 'Invitation: Call' } })
    expect(inviteChanges('a1', first, read(0, at.five, at.half)).change).toMatchObject({ start: at.six, mail: { messageId: '<updated@google.com>', from: 'Markus Walter' } })
    cache.remove('a1', 'INBOX', [2])
    expect(inviteChanges('a1', first, read(0, at.five, at.half))).toEqual({})
  })

  it('keeps how the meeting repeats', () => {
    cache.put('a1', 'INBOX', [
      message(1, '<invitation@google.com>', '2026-11-04T10:00:00.000Z', 'Invitation: Call'),
      message(2, '<ended@google.com>', '2026-11-04T20:29:00.000Z', 'Updated invitation: Call'),
    ])
    inviteChanges('a1', { messageId: '<invitation@google.com>', sent: new Date('2026-11-04T10:00:00.000Z') }, { ...read(0, at.five, at.half), repeat: 'FREQ=WEEKLY' })
    const ended = inviteChanges('a1', { messageId: '<ended@google.com>', sent: new Date('2026-11-04T20:29:00.000Z') }, { ...read(1, at.five, at.half), repeat: 'FREQ=WEEKLY;COUNT=2' })
    expect(ended.was).toMatchObject({ repeat: 'FREQ=WEEKLY', mail: { subject: 'Invitation: Call' } })
  })

  it('knows a meeting is over by its latest version', () => {
    cache.put('a1', 'INBOX', [
      message(1, '<invitation@google.com>', '2026-11-04T10:00:00.000Z', 'Invitation: Call'),
      message(2, '<ended@google.com>', '2026-11-04T20:29:00.000Z', 'Updated invitation: Call'),
    ])
    const first = { messageId: '<invitation@google.com>', sent: new Date('2026-11-04T10:00:00.000Z') }
    inviteChanges('a1', first, { ...read(0, at.five, at.half), repeat: 'FREQ=WEEKLY', lastEnds: null })
    expect(meetingOver('a1', '<invitation@google.com>', Date.parse('2026-12-01T00:00:00.000Z'))).toBe(false)
    expect(inviteChanges('a1', first, { ...read(0, at.five, at.half), repeat: 'FREQ=WEEKLY', lastEnds: null }).change).toBeUndefined()
    keepInviteOf('a1', { messageId: '<ended@google.com>', sent: '2026-11-04T20:29:00.000Z' }, { ...read(1, at.five, at.half), repeat: 'FREQ=WEEKLY;COUNT=2', lastEnds: '2026-11-17T16:30:00.000Z' })
    expect(meetingOver('a1', '<invitation@google.com>', Date.parse('2026-12-01T00:00:00.000Z'))).toBe(true)
    expect(meetingOver('a1', '<invitation@google.com>', Date.parse('2026-11-10T00:00:00.000Z'))).toBe(false)
    expect(inviteChanges('a1', first, { ...read(0, at.five, at.half), repeat: 'FREQ=WEEKLY', lastEnds: null }).change).toMatchObject({ lastEnds: '2026-11-17T16:30:00.000Z' })
    expect(meetingOver('a1', '<unknown@google.com>')).toBe(false)
  })

  it('stores no answer or proposal, which changes no time', () => {
    const reply = { messageId: '<reply@example.com>', sent: new Date('2026-11-05T10:00:00.000Z') }
    cache.put('a1', 'INBOX', [message(3, '<reply@example.com>', '2026-11-05T10:00:00.000Z', 'Accepted: Call')])
    expect(inviteChanges('a1', reply, { ...read(1, at.six, at.halfSix), method: 'REPLY' })).toEqual({})
    expect(inviteChanges('a1', { messageId: '<x@google.com>', sent: new Date('2026-11-04T10:00:00.000Z') }, read(0, at.five, at.half))).toEqual({})
  })
})
