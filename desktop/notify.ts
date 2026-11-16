import { BrowserWindow, Notification, powerMonitor } from 'electron'
import { language, t } from '../server/text/words.ts'
import { DAY_MS } from '../server/text/dates.ts'
import { iconMaker } from './icons.ts'
import type { Summary } from '../server/api/mail.js'
import type { Occurrence } from '../server/api/calendar.js'
import type { Task } from '../server/api/tasks.js'
import type { Item, ServerEvent } from '../server/events.js'
import type { Account } from '../server/api/accounts.js'

const mac = process.platform === 'darwin'

export type Failure = { subject: string; error: string }
export type MailAction = { text: () => string; action: string; failed: (words: Failure) => string }

// Buttons of a mail notification, in order, with the action each applies to its message (see the server's `mailAction`).
const MAIL_ACTIONS: MailAction[] = [
  { text: () => t('Done'), action: 'done', failed: (words) => t('“{subject}” could not be marked done: {error}', words) },
  { text: () => t('Snooze'), action: 'snooze', failed: (words) => t('“{subject}” could not be snoozed: {error}', words) },
  { text: () => t('Delete'), action: 'delete', failed: (words) => t('“{subject}” could not be deleted: {error}', words) },
]

const keyOf = (item: { accountId: string; uid: number }) => `${item.accountId}/${item.uid}`

// The first three names, plus how many more there are.
const listed = (names: string[]) => names.slice(0, 3).join(', ') + (names.length > 3 ? t(' and {n} more', { n: names.length - 3 }) : '')

// Idle time in seconds after which nobody counts as present, such as a Mac that woke with its lid shut.
const AWAY = 120

type Sound = { sound?: boolean; tone?: string }
/** A newly arrived message as the server reports it, with a text preview and whether the sender is a VIP. */
type Arrived = Summary & { preview?: string; vip?: boolean; split?: string }
/** An event about to start, with its calendar's color and the link to join it online, if any. */
type Reminded = Occurrence & { meeting?: string | null; color?: string | null }
type RemindedTask = Task & { color?: string | null }

/**
 * Notifications for new mail, events, tasks and alerts. `show` brings Dispatch forward with something to open,
 * `server()` returns the running server, and `open` opens a meeting link the way a link in mail opens.
 */
const here = () => (language() === 'de' ? 'de' : undefined)

/** "Today", "Tomorrow" or the weekday within a week, else the date. */
function dayName(day: Date, now: Date) {
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((midnight(day) - midnight(now)) / DAY_MS)
  if (days === 0) return t('Today')
  if (days === 1) return t('Tomorrow')
  return day.toLocaleDateString(here(), days > 1 && days < 7 ? { weekday: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' })
}

/** What an event reminder says of when the event is: its day if all-day, minutes within the hour, else its day and time. */
export function reminderWhen({ start, allDay }: Pick<Occurrence, 'start' | 'allDay'>, now = new Date()) {
  if (allDay) return dayName(new Date(`${start}T00:00`), now)
  const startDate = new Date(start)
  const minutes = Math.round((startDate.getTime() - now.getTime()) / 60_000)
  const time = startDate.toLocaleTimeString(here(), { hour: 'numeric', minute: '2-digit' })
  if (minutes <= 0) return t('Now, {time}', { time })
  if (minutes === 1) return t('In 1 minute, {time}', { time })
  if (minutes <= 60) return t('In {n} minutes, {time}', { n: minutes, time })
  return t('{day}, {time}', { day: dayName(startDate, now), time })
}

export function notifier({ show, server, open }: { show: (event?: ServerEvent | null) => void; server: () => Record<string, any>; open: (url: string) => void }) {
  // Strong references: a notification that is garbage collected loses its button handlers.
  const notifications: Set<Notification> = new Set()
  // The notification shown for each message, keyed by account and UID, withdrawn once the message is read.
  const mailNotifications: Map<string, Notification> = new Map()
  // Messages whose notification is waiting for its icon (same key); reading one removes it.
  const coming: Set<string> = new Set()
  const drawn = iconMaker((address) => server().pictureOf(address))
  // Reminders that fired while nobody was at the computer, keyed by occurrence; `waiting` is the loop that waits for someone to return.
  const missed: Map<string, { notification: Notification; occurrence: Reminded; sound: Sound }> = new Map()
  let waiting: NodeJS.Timeout | null = null

  /**
   * Notifies of new messages while Dispatch is in the background: one notification per message, or a single one naming
   * the senders when more than three arrive. A message's notification shows the sender's picture or initials, the
   * subject and a preview (on macOS the subject is the subtitle), the account when there are several, and the buttons
   * Done, Snooze, Delete and Reply. Reply writes a reply in the window and sends it like the composer does, after the
   * delay in which Z undoes it. Notifications of one conversation stack. A notification goes once the message is read or
   * leaves the inbox (`withdraw`). `sound: false` makes it silent; `tone` picks the sound (Settings → Notifications).
   */
  async function notify(account: Account, messages: Arrived[], { sound = true, tone, accounts = 1 }: Sound & { accounts?: number } = {}) {
    if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
    const to = accounts > 1 ? account.label || account.email : null
    const senders = [...new Set((messages.map((m) => m.from.name || m.from.address).filter(Boolean) as string[]))]
    const shown: { title: string; subtitle?: string; body: string; message?: Arrived; group: string }[] =
      messages.length > 3
        ? [
            {
              title: t('{n} new messages', { n: messages.length }),
              body: listed(senders),
              group: account.id,
            },
          ]
        : messages.map((m) => {
            const subject = [to, m.subject || t('(no subject)')].filter(Boolean).join(' · ')
            const from = m.from.name || m.from.address || account.email
            const title = m.vip ? `★ ${from}` : from
            const group = `${m.accountId}/${m.threadId ?? m.messageId ?? m.uid}`
            return mac ? { title, subtitle: subject, body: m.preview ?? '', message: m, group } : { title, body: [subject, m.preview].filter(Boolean).join('\n'), message: m, group }
          })
    const items = shown.map(({ message }) => message && { accountId: message.accountId, folder: message.folder, uid: message.uid, messageId: message.messageId })
    for (const item of items) if (item) coming.add(keyOf(item))
    const icons = await Promise.all(shown.map(({ message }) => (message?.from.name || message?.from.address) && drawn.person(message.from)))
    shown.forEach(({ title, subtitle, body, message, group }, i) => {
      const item = items[i]
      // Skip it if the message was read while its icon was being drawn.
      if (item && !coming.delete(keyOf(item))) return
      const notification = new Notification({
        ...(item && { id: keyOf(item) }),
        groupId: group,
        ...(to && { groupTitle: to }),
        title,
        ...(subtitle && { subtitle }),
        body,
        ...(icons[i] && { icon: icons[i] }),
        silent: !sound,
        ...(sound && tone && { sound: tone }),
        ...(message && { actions: MAIL_ACTIONS.map(({ text }) => ({ type: ('button' as const), text: text() })), hasReply: true, replyPlaceholder: t('Reply') }),
      })
      // Clicking brings Dispatch forward and opens the message, in the inbox split it went to, if any.
      notification.on('click', () => show(message && { type: 'open', id: message.id, accountId: message.accountId, messageId: message.messageId, ...(message.split && { split: message.split }) }))
      notification.on('close', () => (notifications.delete(notification), item && mailNotifications.get(keyOf(item)) === notification && mailNotifications.delete(keyOf(item))))
      if (message && item) {
        const subject = message.subject || t('(no subject)')
        notification.on('action', ({ actionIndex }) => MAIL_ACTIONS[actionIndex] && mailAction({ ...item, threadId: message.threadId ?? null }, MAIL_ACTIONS[actionIndex], subject))
        notification.on('reply', ({ reply }) => reply.trim() && show({ type: 'reply', item, text: reply }))
        mailNotifications.set(keyOf(item), notification)
      }
      notifications.add(notification)
      notification.show()
    })
  }

  /** Withdraws a message's notification once it is read (here or elsewhere) or leaves the inbox. */
  function withdraw(accountId: string, uid: number) {
    coming.delete(keyOf({ accountId, uid }))
    const notification = mailNotifications.get(keyOf({ accountId, uid }))
    if (!notification) return
    mailNotifications.delete(keyOf({ accountId, uid }))
    notification.close()
  }

  /** Runs Done, Snooze or Delete from a notification without the window; the window then shows the inbox without the message. */
  async function mailAction(item: Item & { threadId: string | null }, { action, failed }: MailAction, subject: string) {
    try {
      await server().mailAction(item, action)
    } catch (e) {
      alert(failed({ subject, error: (e as Error).message }))
    }
  }

  /**
   * Reminds of an event about to start, even when the window is in front. An online meeting gets a Join button that
   * opens its link; every reminder has Snooze (remind again in five minutes), and clicking shows the event in the
   * calendar. A reminder that fired while nobody was at the computer (such as a Mac that woke with its lid shut) is
   * shown again once someone returns, if the event hasn't ended. An event starting now stays until dismissed where the
   * system allows it (Windows and Linux; on macOS it depends on the user's alert or banner choice).
   */
  async function remind(occurrence: Reminded, { sound = true, tone }: Sound = {}) {
    if (!Notification.isSupported()) return
    missed.get(occurrence.id)?.notification.close()
    missed.delete(occurrence.id)
    const icon = await drawn.event(occurrence)
    const minutes = Math.round((Date.parse(occurrence.start) - Date.now()) / 60_000)
    const when = reminderWhen(occurrence)
    const buttons = [...(occurrence.meeting ? [{ text: t('Join'), run: () => open((occurrence.meeting as string)) }] : []), { text: t('Snooze'), run: () => server().snoozeReminder(occurrence) }]
    const now = !occurrence.allDay && minutes <= 0
    const notification = new Notification({
      id: `event/${occurrence.id}`,
      title: occurrence.summary || t('Untitled event'),
      body: [when, occurrence.location].filter(Boolean).join(' · '),
      ...(icon && { icon }),
      silent: !sound,
      ...(sound && tone && { sound: tone }),
      ...(now && { timeoutType: 'never', urgency: 'critical' }),
      actions: buttons.map(({ text }) => ({ type: 'button', text })),
    })
    const seen = () => missed.get(occurrence.id)?.notification === notification && missed.delete(occurrence.id)
    notification.on('click', () => (seen(), show({ type: 'event', id: occurrence.id, start: occurrence.start })))
    notification.on('action', ({ actionIndex }) => (seen(), buttons[actionIndex]?.run()))
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
    if (powerMonitor.getSystemIdleTime() < AWAY) return
    missed.set(occurrence.id, { notification, occurrence, sound: { sound, tone } })
    waiting ??= setInterval(() => {
      if (powerMonitor.getSystemIdleTime() >= AWAY) return
      clearInterval((waiting as NodeJS.Timeout))
      waiting = null
      const again = [...missed.values()]
      missed.clear()
      for (const { notification, occurrence, sound } of again) {
        notification.close()
        if (Date.parse(occurrence.end) > Date.now()) remind(occurrence, sound)
      }
    }, 10_000)
  }

  /** Reminds of a task, with Done and Tomorrow buttons (mark it done, or move it a day on, without the window); clicking shows it in Tasks. */
  async function remindTask(task: RemindedTask, { sound = true, tone }: Sound = {}) {
    if (!Notification.isSupported()) return
    const due = task.due && task.due.length > 10 ? new Date(task.due).toLocaleTimeString(language() === 'de' ? 'de' : undefined, { hour: 'numeric', minute: '2-digit' }) : null
    const icon = await drawn.task(task)
    const notification = new Notification({
      id: `task/${task.id}`,
      title: task.title || t('Untitled task'),
      body: [due ? t('Due {time}', { time: due }) : t('Reminder'), task.mail?.subject].filter(Boolean).join(' · '),
      ...(icon && { icon }),
      silent: !sound,
      ...(sound && tone && { sound: tone }),
      actions: [
        { type: 'button', text: t('Done') },
        { type: 'button', text: t('Tomorrow') },
      ],
    })
    notification.on('click', () => show({ type: 'task', id: task.id }))
    notification.on('action', ({ actionIndex }) =>
      server()
        .taskAction(task.id, actionIndex === 0 ? 'done' : 'tomorrow')
        .catch((e: Error) => alert(t('“{title}” could not be changed: {error}', { title: task.title, error: e.message }))),
    )
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
  }

  /** The morning digest of tasks due today and overdue; a click shows Tasks' Today. */
  async function tasksDue(due: RemindedTask[], { sound = true, tone }: Sound = {}) {
    if (!Notification.isSupported()) return
    const icon = await drawn.task({})
    const notification = new Notification({
      title: due.length === 1 ? t('1 task due today') : t('{n} tasks due today', { n: due.length }),
      body: listed(due.map((task) => task.title)),
      ...(icon && { icon }),
      silent: !sound,
      ...(sound && tone && { sound: tone }),
    })
    notification.on('click', () => show({ type: 'task' }))
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
  }

  /**
   * Urgent news that can't wait for the window, such as mail that was not sent; when the window is focused the UI
   * shows it itself. macOS already heads every notification with the app name, so the title is empty there.
   */
  function alert(text: string) {
    if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
    const notification = new Notification({ title: mac ? '' : 'Dispatch', body: text })
    notification.on('click', () => show())
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
  }

  return { notify, withdraw, remind, remindTask, tasksDue, alert }
}
