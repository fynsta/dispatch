import { BrowserWindow, clipboard, Notification, powerMonitor } from 'electron'
import { locale, t } from '../server/text/words.ts'
import { clock } from '../server/text/days.ts'
import { startText, type Glance } from '../server/system/glance.ts'
import { ONE_BY_ONE } from '../server/system/notifications.ts'
import { timed } from '../server/tasks/due.ts'
import { accountName } from '../server/accounts/names.ts'
import { iconMaker } from './icons.ts'
import type { Summary } from '../server/api/mail.js'
import type { Occurrence } from '../server/api/calendar.js'
import type { Task } from '../server/api/tasks.js'
import type { ServerEvent } from '../server/events.js'
import type { Conversation } from '../server/api/mail.js'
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
/** A newly arrived message as the server reports it, with what to show of it (`glanceOf`) and whether the sender is a VIP. */
type Arrived = Summary & Partial<Glance> & { vip?: boolean; split?: string }
type Button = { text: string; run: () => void }
/** An event about to start, with its calendar's color and the link to join it online, if any. */
type Reminded = Occurrence & { meeting?: string | null; color?: string | null }
type RemindedTask = Task & { color?: string | null }

/** What an event reminder says of when the event is: minutes within the hour, else its `startText`. */
export function reminderWhen({ start, allDay }: Pick<Occurrence, 'start' | 'allDay'>, now = new Date()) {
  const minutes = Math.round((Date.parse(start) - now.getTime()) / 60_000)
  if (allDay || minutes > 60) return startText({ start, allDay }, now)
  const time = clock(new Date(start), { locale })
  if (minutes <= 0) return t('Now, {time}', { time })
  if (minutes === 1) return t('In 1 minute, {time}', { time })
  return t('In {n} minutes, {time}', { n: minutes, time })
}

/**
 * Notifications for new mail, events, tasks and alerts. `show` brings Dispatch forward with something to open,
 * `server()` returns the running server, and `open` opens a meeting link the way a link in mail opens.
 */
export function notifier({
  show,
  server,
  open,
  inPage,
}: {
  show: (event?: ServerEvent | null) => void
  server: () => Record<string, any>
  open: (url: string) => void
  /** Makes each notification in a demo's page instead (`pageNotifications`). */
  inPage?: ((options: Electron.NotificationConstructorOptions) => Notification) | null
}) {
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
    const to = accounts > 1 ? accountName(account) : null
    const senders = [...new Set((messages.map((m) => m.from.name || m.from.address).filter(Boolean) as string[]))]
    const shown: { title: string; subtitle?: string; body: string; message?: Arrived; group: string }[] =
      messages.length > ONE_BY_ONE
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
      const own = message ? ownButtons(message) : []
      const notification = put(
        {
          ...(item && { id: keyOf(item) }),
          groupId: group,
          ...(to && { groupTitle: to }),
          title,
          ...(subtitle && { subtitle }),
          body,
          ...(icons[i] && { icon: icons[i] }),
          ...(message && { actions: [...own.map(({ text }) => text), ...MAIL_ACTIONS.map(({ text }) => text())].map((text) => ({ type: 'button' as const, text })), hasReply: true, replyPlaceholder: t('Reply') }),
        },
        { sound, tone },
        // Clicking brings Dispatch forward and opens the message, in the inbox split it went to, if any.
        () => show(message && { type: 'open', id: message.id, accountId: message.accountId, messageId: message.messageId, ...(message.split && { split: message.split }) }),
      )
      if (message && item) {
        const subject = message.subject || t('(no subject)')
        notification.on('close', () => mailNotifications.get(keyOf(item)) === notification && mailNotifications.delete(keyOf(item)))
        const conversation = { items: [item], ids: [message.messageId, ...(message.parents ?? [])].filter((id) => id !== null), threadId: message.threadId ?? null }
        notification.on('action', ({ actionIndex }) => {
          if (actionIndex < own.length) return own[actionIndex].run()
          const action = MAIL_ACTIONS[actionIndex - own.length]
          if (action) mailAction(conversation, action, subject)
        })
        notification.on('reply', ({ reply }) => reply.trim() && show({ type: 'reply', item, text: reply }))
        mailNotifications.set(keyOf(item), notification)
      }
    })
  }

  /** The buttons a message's notification has before Done, Snooze and Delete: Copy code, or Find message for the user's own message a bounce or receipt is about. */
  function ownButtons({ code, original, accountId }: Arrived): Button[] {
    if (code) return [{ text: t('Copy code'), run: () => clipboard.writeText(code) }]
    if (original) return [{ text: t('Find message'), run: () => show({ type: 'open', id: '', accountId, messageId: original }) }]
    return []
  }

  /** Withdraws a message's notification once it is read (here or elsewhere) or leaves the inbox. */
  function withdraw(accountId: string, uid: number) {
    coming.delete(keyOf({ accountId, uid }))
    const notification = mailNotifications.get(keyOf({ accountId, uid }))
    if (!notification) return
    mailNotifications.delete(keyOf({ accountId, uid }))
    notification.close()
  }

  /** Runs Done, Snooze or Delete on a notification's conversation without the window; the window then shows the inbox without it. */
  async function mailAction(conversation: Conversation, { action, failed }: MailAction, subject: string) {
    try {
      await server().mailAction(conversation, action)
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
    const seen = () => missed.get(occurrence.id)?.notification === notification && missed.delete(occurrence.id)
    const notification = put(
      {
        id: `event/${occurrence.id}`,
        title: occurrence.summary || t('Untitled event'),
        body: [when, occurrence.location].filter(Boolean).join(' · '),
        ...(icon && { icon }),
        ...(now && { timeoutType: 'never', urgency: 'critical' }),
        actions: buttons.map(({ text }) => ({ type: 'button', text })),
      },
      { sound, tone },
      () => (seen(), show({ type: 'event', id: occurrence.id, start: occurrence.start })),
    )
    notification.on('action', ({ actionIndex }) => (seen(), buttons[actionIndex]?.run()))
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
    const due = timed(task) ? clock(new Date(task.due!), { locale }) : null
    const icon = await drawn.task(task)
    const notification = put(
      {
        id: `task/${task.id}`,
        title: task.title || t('Untitled task'),
        body: [due ? t('Due {time}', { time: due }) : t('Reminder'), task.mail?.subject].filter(Boolean).join(' · '),
        ...(icon && { icon }),
        actions: [
          { type: 'button', text: t('Done') },
          { type: 'button', text: t('Tomorrow') },
        ],
      },
      { sound, tone },
      () => show({ type: 'task', id: task.id }),
    )
    notification.on('action', ({ actionIndex }) =>
      server()
        .taskAction(task.id, actionIndex === 0 ? 'done' : 'tomorrow')
        .catch((e: Error) => alert(t('“{title}” could not be changed: {error}', { title: task.title, error: e.message }))),
    )
  }

  /** The morning digest of tasks due today and overdue; a click shows Tasks' Today. */
  async function tasksDue(due: RemindedTask[], sound: Sound = {}) {
    if (!Notification.isSupported()) return
    const icon = await drawn.task({})
    const title = due.length === 1 ? t('1 task due today') : t('{n} tasks due today', { n: due.length })
    put({ title, body: listed(due.map((task) => task.title)), ...(icon && { icon }) }, sound, () => show({ type: 'task' }))
  }

  /**
   * Urgent news that can't wait for the window, such as mail that was not sent; when the window is focused the UI
   * shows it itself. macOS already heads every notification with the app name, so the title is empty there.
   */
  function alert(text: string) {
    if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
    put({ title: mac ? '' : 'Dispatch', body: text }, {}, () => show())
  }

  /** Shows a notification, silent or with `tone`, that `onClick` answers; it is kept until it closes. */
  function put(options: Electron.NotificationConstructorOptions, { sound = true, tone }: Sound, onClick: () => void) {
    const notification = inPage ? inPage(options) : new Notification({ ...options, silent: !sound, ...(sound && tone && { sound: tone }) })
    notification.on('click', onClick)
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
    return notification
  }

  return { notify, withdraw, remind, remindTask, tasksDue, alert }
}
