import { CircleAlert, CloudOff } from 'lucide-react'
import { call } from '../api'
import { t, tn } from '../i18n'
import { Task } from '../../../server/api/tasks.ts'
import type { AppScope } from './scope'
import type { Badge } from '../components/Rail'
import { totalOf } from '../search/searches'
import { offlineLabel } from '../mail/offline'
import type { SectionId } from '../../../server/sections.ts'

export function sectionBadges(scope: Pick<AppScope, 'data' | 'tasks' | 'calendar' | 'outboxOps'>): Partial<Record<SectionId, Badge>> {
  const { unread, feedUnread, outbox } = scope.data
  const tasks = scope.tasks.taskData?.tasks ?? []
  const badges: Partial<Record<SectionId, Badge>> = {}
  const unreadMail = totalOf(unread)
  const mailOffline = outbox.offline.length > 0
  const unfetchedCalendars = scope.calendar.calendars.filter((c) => !c.hidden && c.error).length
  const tryAgain = {
    label: t('Try again now'),
    run: () => {
      if (mailOffline) scope.outboxOps.tryAgain()
      if (unfetchedCalendars) call('POST /api/calendars/refresh', {}).catch(() => {}).then(() => scope.calendar.refreshCalendars())
    },
  }
  if (unreadMail || mailOffline)
    badges.mail = {
      ...(unreadMail && { count: unreadMail }),
      ...(mailOffline && { trouble: CloudOff, fix: tryAgain }),
      label: [unreadMail ? tn(unreadMail, '{n} unread', '{n} unread') : '', mailOffline ? offlineLabel(outbox.cutOff) : ''].filter(Boolean).join(' · '),
    }
  const due = Task.dueBy(tasks, new Date())
  if (due.length) badges.tasks = { count: due.length, alert: due.some((task) => task.isLate()), label: tn(due.length, '{n} due today or overdue', '{n} due today or overdue') }
  if (unfetchedCalendars) badges.calendar = { trouble: CircleAlert, fix: tryAgain, label: tn(unfetchedCalendars, '{n} calendar could not be fetched', '{n} calendars could not be fetched') }
  if (feedUnread.INBOX) badges.feeds = { count: feedUnread.INBOX, label: tn(feedUnread.INBOX, '{n} unread', '{n} unread') }
  return badges
}
