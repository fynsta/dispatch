import { describe, expect, it, vi } from 'vitest'
import { tabNotifications } from './tabNotifications.ts'

const account = { id: 'a', email: 'me@example.com' }
const message = (fields = {}) => ({ id: 'a:INBOX:1', accountId: 'a', uid: 1, messageId: '<1@test>', from: { name: 'Anna', address: 'anna@example.com' }, subject: 'Lunch?', preview: 'Shall we try the new place?', ...fields })

function tab({ open = true } = {}) {
  const tell = vi.fn()
  return { tell, ...tabNotifications(tell, () => open) }
}

describe('notifications for a browser’s tab', () => {
  it('tell it each new message, as the app’s notifications word it', () => {
    const { tell, onNewMail } = tab()
    onNewMail(account, [message(), message({ id: 'a:INBOX:2', uid: 2, messageId: '<2@test>', preview: '', onScreen: true })], { sound: false, accounts: 1 })
    expect(tell.mock.calls).toEqual([
      [{ type: 'notification', id: 'a/1', title: 'Anna', body: 'Lunch?\nShall we try the new place?', silent: true, opens: { type: 'open', id: 'a:INBOX:1', accountId: 'a', messageId: '<1@test>' } }],
      [{ type: 'notification', id: 'a/2', title: 'Anna', body: 'Lunch?', silent: true, onScreen: true, opens: { type: 'open', id: 'a:INBOX:2', accountId: 'a', messageId: '<2@test>' } }],
    ])
  })

  it('tell it one for many messages that came at once', () => {
    const { tell, onNewMail } = tab()
    onNewMail(account, [1, 2, 3, 4].map((uid) => message({ uid, from: { name: uid % 2 ? 'Anna' : 'Ben' } })), { sound: true, accounts: 1 })
    expect(tell.mock.calls).toEqual([[{ type: 'notification', title: '4 new messages', body: 'Anna, Ben', silent: false }]])
  })

  it('tell it reminders of events and tasks', () => {
    const { tell, onReminder, onTaskReminder, onTasksDue } = tab()
    const start = new Date().toISOString()
    onReminder({ id: 'o1', summary: 'Standup', location: 'Room 2', start, allDay: false }, { sound: true })
    onTaskReminder({ id: 't1', title: 'Send Anna the contract', due: '2026-10-23' }, { sound: true })
    onTasksDue([{ title: 'Water the plants' }], { sound: false })
    expect(tell.mock.calls.map(([event]) => event)).toEqual([
      { type: 'notification', id: 'event/o1', title: 'Standup', body: expect.stringMatching(/^Now, .+ · Room 2$/), silent: false, opens: { type: 'event', id: 'o1', start } },
      { type: 'notification', id: 'task/t1', title: 'Send Anna the contract', body: 'Reminder', silent: false, opens: { type: 'task', id: 't1' } },
      { type: 'notification', title: '1 task due today', body: 'Water the plants', silent: true, opens: { type: 'task' } },
    ])
  })

  it('keep none for a tab opened later', () => {
    const { tell, onNewMail, onTasksDue } = tab({ open: false })
    onNewMail(account, [message()], { sound: true, accounts: 1 })
    onTasksDue([{ title: 'Water the plants' }], { sound: true })
    expect(tell).not.toHaveBeenCalled()
  })
})
