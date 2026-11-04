import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resetData } from '../../test/platform.ts'
import * as cache from '../mail/cache.ts'
import { inviteChanges, inviteChangesFor } from './inviteChanges.ts'

const at = { five: '2026-11-10T16:00:00.000Z', half: '2026-11-10T16:30:00.000Z', six: '2026-11-10T17:00:00.000Z', halfSix: '2026-11-10T17:30:00.000Z' }
// A mail about the meeting as invitesBesides gives it.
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
  it('says where a later invitation moved it, and what an earlier one had set', () => {
    expect(inviteChangesFor(invitation, [moved])).toEqual({ change: { mail: moved.mail, start: at.six, end: at.halfSix, location: 'Room 4' } })
    expect(inviteChangesFor(moved, [invitation])).toEqual({ was: { mail: invitation.mail, start: at.five, end: at.half, location: 'Room 4' } })
  })

  it('goes by the organizer’s numbering rather than when the mail came', () => {
    const late = { ...invitation, sent: '2026-11-05T08:00:00.000Z' }
    expect(inviteChangesFor(late, [moved]).change?.mail).toBe(moved.mail)
  })

  it('says nothing where the later mail keeps the time and place, as when only the description changed', () => {
    expect(inviteChangesFor(invitation, [said('described', '2026-11-04T12:00:00.000Z', 1)])).toEqual({})
  })

  it('takes the latest version, which may have moved it back', () => {
    const back = said('back', '2026-11-05T09:00:00.000Z', 2)
    expect(inviteChangesFor(invitation, [moved, back])).toEqual({})
    expect(inviteChangesFor(back, [invitation, moved]).was?.mail).toBe(moved.mail)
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

  it('knows the other mail once it has been read, and no more once it is gone', () => {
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

  it('stores no answer or proposal, which changes no time', () => {
    const reply = { messageId: '<reply@example.com>', sent: new Date('2026-11-05T10:00:00.000Z') }
    cache.put('a1', 'INBOX', [message(3, '<reply@example.com>', '2026-11-05T10:00:00.000Z', 'Accepted: Call')])
    expect(inviteChanges('a1', reply, { ...read(1, at.six, at.halfSix), method: 'REPLY' })).toEqual({})
    expect(inviteChanges('a1', { messageId: '<x@google.com>', sent: new Date('2026-11-04T10:00:00.000Z') }, read(0, at.five, at.half))).toEqual({})
  })
})
