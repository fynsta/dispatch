import { t, tn } from '../i18n'
import { dueCount, late, topLevel } from '../tasks/tasks'
import type { AppScope } from './scope'
import type { Badge, SectionId } from './sections'

/**
 * Each section's badge in the rail, from what it knows: Mail's unread and accounts out of reach, the tasks due and
 * overdue, calendars that could not be fetched, the feeds' unread. A section with nothing to say has none.
 */
export function sectionBadges(scope: Pick<AppScope, 'data' | 'tasks' | 'calendar'>): Partial<Record<SectionId, Badge>> {
  const { unread, feedUnread, outbox } = scope.data
  const tasks = scope.tasks.taskData?.tasks ?? []
  const badges: Partial<Record<SectionId, Badge>> = {}
  const mail = Object.values(unread).reduce((sum, n) => sum + n, 0)
  const offline = outbox.offline.length > 0
  if (mail || offline)
    badges.mail = {
      count: mail,
      dot: offline && !mail,
      alert: offline,
      label: [mail ? tn(mail, '{n} unread', '{n} unread') : '', offline ? t('Offline') : ''].filter(Boolean).join(' · '),
    }
  const due = dueCount(tasks)
  if (due) badges.tasks = { count: due, alert: topLevel(tasks).some((task) => late(task)), label: tn(due, '{n} due today or overdue', '{n} due today or overdue') }
  const failed = scope.calendar.calendars.filter((c) => !c.hidden && c.error)
  if (failed.length) badges.calendar = { dot: true, alert: true, label: tn(failed.length, '{n} calendar could not be fetched', '{n} calendars could not be fetched') }
  if (feedUnread.INBOX) badges.feeds = { count: feedUnread.INBOX, label: tn(feedUnread.INBOX, '{n} unread', '{n} unread') }
  return badges
}
