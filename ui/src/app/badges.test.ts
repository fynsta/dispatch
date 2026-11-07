import { describe, expect, it } from 'vitest'
import { sectionBadges } from './badges'
import type { Task } from '../../../server/api/tasks.js'

const scope = ({ unread = {}, feeds = 0, offline = [] as string[], tasks = [] as Partial<Task>[], failing = false }) =>
  ({
    data: { unread, feedUnread: { INBOX: feeds }, outbox: { offline } },
    tasks: { taskData: { tasks, lists: [] } },
    calendar: { calendars: [{ id: 'c1', hidden: false, error: failing ? 'Could not reach it' : null }] },
  }) as unknown as Parameters<typeof sectionBadges>[0]

const day = (days: number) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

describe('the sections’ badges', () => {
  it('counts what wants looking at in each section, and leaves the others without one', () => {
    expect(sectionBadges(scope({ unread: { a1: 3, a2: 4 }, feeds: 2 }))).toEqual({
      mail: { count: 7, dot: false, alert: false, label: '7 unread' },
      feeds: { count: 2, label: '2 unread' },
    })
  })

  it('turns red where something is wrong: an account out of reach, a task overdue, a calendar not fetched', () => {
    const badges = sectionBadges(scope({ offline: ['a1'], tasks: [{ id: 't1', title: 'Late', due: day(-1), done: null }], failing: true }))
    expect(badges.mail).toEqual({ count: 0, dot: true, alert: true, label: 'Offline' })
    expect(badges.tasks).toEqual({ count: 1, alert: true, label: '1 due today or overdue' })
    expect(badges.calendar).toEqual({ dot: true, alert: true, label: '1 calendar could not be fetched' })
  })
})
