import { CircleAlert, CloudOff } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { sectionBadges } from './badges'
import { Task, type TaskFields } from '../../../server/api/tasks.ts'

const task = (fields: Pick<TaskFields, 'id' | 'title' | 'due' | 'done'> & Partial<TaskFields>) =>
  new Task({ list: 'local', notes: '', remind: null, repeat: null, important: false, parent: null, created: '2026-10-01T00:00:00.000Z', attachments: [], mail: null, ...fields })

const scope = ({ unread = {}, feeds = 0, offline = [] as string[], tasks = [] as Task[], failing = false }) =>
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
  it('counts what wants looking at in each section, and leaves the others without a badge', () => {
    expect(sectionBadges(scope({ unread: { a1: 3, a2: 4 }, feeds: 2 }))).toEqual({
      mail: { count: 7, label: '7 unread' },
      feeds: { count: 2, label: '2 unread' },
    })
  })

  it('turns a count red only for tasks overdue', () => {
    const badges = sectionBadges(scope({ tasks: [task({ id: 't1', title: 'Late', due: day(-1), done: null })] }))
    expect(badges.tasks).toEqual({ count: 1, alert: true, label: '1 due today or overdue' })
  })

  it('turns red only for a task it counts', () => {
    const tasks = [
      task({ id: 't1', title: 'Today', due: day(0), done: null }),
      task({ id: 't2', title: 'Late step', due: day(-1), done: null, parent: 'gone' }),
    ]
    expect(sectionBadges(scope({ tasks })).tasks).toEqual({ count: 1, alert: false, label: '1 due today or overdue' })
  })

  it('marks what is wrong with an icon, apart from the unread count', () => {
    const badges = sectionBadges(scope({ unread: { a1: 2 }, offline: ['a2'], failing: true }))
    const fix = { label: 'Try again now', run: expect.any(Function) }
    expect(badges.mail).toEqual({ count: 2, trouble: CloudOff, fix, label: '2 unread · Offline' })
    expect(badges.calendar).toEqual({ trouble: CircleAlert, fix, label: '1 calendar could not be fetched' })
  })
})
