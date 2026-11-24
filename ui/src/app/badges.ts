import { CircleAlert, CloudOff } from 'lucide-react'
import { call } from '../api'
import { t, tn } from '../i18n'
import { dueCount, late, topLevel } from '../tasks/tasks'
import type { AppScope } from './scope'
import type { Badge } from '../components/Rail'
import type { SectionId } from '../../../server/sections.ts'

/** Rail badge per section: mail unread/offline, tasks due or overdue, calendars that failed to fetch, feed unread. Sections with nothing to report get none. */
export function sectionBadges(scope: Pick<AppScope, 'data' | 'tasks' | 'calendar' | 'outboxOps'>): Partial<Record<SectionId, Badge>> {
  const { unread, feedUnread, outbox } = scope.data
  const tasks = scope.tasks.taskData?.tasks ?? []
  const badges: Partial<Record<SectionId, Badge>> = {}
  const unreadMail = Object.values(unread).reduce((sum, n) => sum + n, 0)
  const mailOffline = outbox.offline.length > 0
  const unfetchedCalendars = scope.calendar.calendars.filter((c) => !c.hidden && c.error).length
  // Either is most likely the connection, so trying one again tries both.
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
      label: [unreadMail ? tn(unreadMail, '{n} unread', '{n} unread') : '', mailOffline ? t('Offline') : ''].filter(Boolean).join(' · '),
    }
  const due = dueCount(tasks)
  if (due) badges.tasks = { count: due, alert: topLevel(tasks).some((task) => late(task)), label: tn(due, '{n} due today or overdue', '{n} due today or overdue') }
  if (unfetchedCalendars) badges.calendar = { trouble: CircleAlert, fix: tryAgain, label: tn(unfetchedCalendars, '{n} calendar could not be fetched', '{n} calendars could not be fetched') }
  if (feedUnread.INBOX) badges.feeds = { count: feedUnread.INBOX, label: tn(feedUnread.INBOX, '{n} unread', '{n} unread') }
  return badges
}
