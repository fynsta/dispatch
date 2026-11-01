import { BrowserWindow, Notification, powerMonitor } from 'electron'
import { listAccounts } from '../server/accounts/accounts.ts'
import { language, t } from '../server/words.ts'
import { iconMaker } from './icons.ts'

const mac = process.platform === 'darwin'

export type Failure = { subject: string; error: string }
export type MailAction = { text: () => string; action: string; failed: (words: Failure) => string }

// A mail notification's buttons, in order, and what each does to its message (see the server's `mailAction`).
const MAIL_ACTIONS: MailAction[] = [
  { text: () => t('Done'), action: 'done', failed: (words) => t('“{subject}” could not be marked done: {error}', words) },
  { text: () => t('Snooze'), action: 'snooze', failed: (words) => t('“{subject}” could not be snoozed: {error}', words) },
  { text: () => t('Delete'), action: 'delete', failed: (words) => t('“{subject}” could not be deleted: {error}', words) },
]

const keyOf = (item: { accountId: string; uid: number }) => `${item.accountId}/${item.uid}`

// The first three of some names, and how many more there are.
const listed = (names: string[]) => names.slice(0, 3).join(', ') + (names.length > 3 ? t(' and {n} more', { n: names.length - 3 }) : '')

// Nobody has used the keyboard or the mouse for this long, in seconds, as with the Mac asleep, its lid shut.
const AWAY = 120

type Sound = { sound?: boolean; tone?: string }
/** A message that came, as the server tells of it: with the start of its text, and whether its sender is a VIP. */
type Arrived = import('../server/api/mail.js').Summary & { preview?: string; vip?: boolean; split?: string }
/** An event about to start, with its calendar's color and the link to join it online, if any. */
type Reminded = import('../server/api/calendar.js').Occurrence & { meeting?: string | null; color?: string | null }
type RemindedTask = import('../server/api/tasks.js').Task & { color?: string | null }

/**
 * The notifications of new mail, events, tasks and alerts. `show` brings Dispatch forward with what to open, `server()`
 * is the server running, and `open` opens a meeting's link as a link in mail would.
 */
export function notifier({ show, server, open }: { show: (event?: import('../server/events.js').ServerEvent | null) => void; server: () => Record<string, any>; open: (url: string) => void }) {
  // Notifications are kept until they close: one that is collected takes its buttons' handlers with it.
  const notifications: Set<Notification> = new Set()
  // The notification shown for each message, by account and UID, to take back once it is read.
  const mailNotifications: Map<string, Notification> = new Map()
  // Messages whose notification waits for its icon, by the same key, which reading them takes out.
  const coming: Set<string> = new Set()
  const drawn = iconMaker()
  // Reminders that came while nobody was at the computer, by occurrence, and the loop that waits for someone to be.
  const missed: Map<string, { notification: Notification; occurrence: Reminded; sound: Sound }> = new Map()
  let waiting: NodeJS.Timeout | null = null

  /**
   * A notification per new message while Dispatch is in the background; one for all of them when many come at once, which
   * names who they are from. A message's shows its sender's picture or initials, its subject and the start of its text (on
   * macOS the subject as its subtitle), the account it came to where there are several, and has Done, Snooze and Delete,
   * and Reply, which writes the reply into a reply in the window and sends it as the composer does, after the delay in
   * which Z takes it back. Those of one conversation stack together. It goes once the message is read or leaves the inbox
   * (`withdraw`). Without `sound` it comes quietly, and with `tone` with that sound, as Settings → Notifications may say.
   */
  async function notify(account: import('../server/api/accounts.js').Account, messages: Arrived[], { sound = true, tone }: Sound = {}) {
    if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
    const to = listAccounts().length > 1 ? account.label || account.email : null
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
      // Read while its icon was drawn, it no longer needs telling.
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
      // Clicking brings Dispatch forward and opens the message, in the split of the inbox it went to if any.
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

  /**
   * Takes back the notification of a message read, here or anywhere else, or gone from the inbox.
   */
  function withdraw(accountId: string, uid: number) {
    coming.delete(keyOf({ accountId, uid }))
    const notification = mailNotifications.get(keyOf({ accountId, uid }))
    if (!notification) return
    mailNotifications.delete(keyOf({ accountId, uid }))
    notification.close()
  }

  /**
   * Done, Snooze or Delete from a notification: without the window, which then shows the inbox without the message.
   */
  async function mailAction(item: import('../server/events.js').Item & { threadId: string | null }, { action, failed }: MailAction, subject: string) {
    try {
      await server().mailAction(item, action)
    } catch (e) {
      alert(failed({ subject, error: (e as Error).message }))
    }
  }

  /**
   * A reminder of an event about to start, even with the window in front, as a meeting is worth looking up for. One held
   * online has Join, which opens its link, and each has Snooze, which reminds again five minutes on; clicking it shows the
   * event in the calendar. One that came while nobody was at the computer, as when it woke for a moment with its lid
   * shut, comes again once someone is, if the event hasn't ended. One starting now stays until it is dismissed, where the
   * system lets a notification say so (Windows and Linux; on macOS that is the user's choice of alerts or banners).
   */
  async function remind(occurrence: Reminded, { sound = true, tone }: Sound = {}) {
    if (!Notification.isSupported()) return
    missed.get(occurrence.id)?.notification.close()
    missed.delete(occurrence.id)
    const icon = await drawn.event(occurrence)
    const at = new Date(occurrence.start)
    const minutes = Math.round((at.getTime() - Date.now()) / 60_000)
    const time = at.toLocaleTimeString(language() === 'de' ? 'de' : undefined, { hour: 'numeric', minute: '2-digit' })
    const when = occurrence.allDay
      ? t('Today')
      : minutes <= 0
        ? t('Now, {time}', { time })
        : minutes === 1
          ? t('In 1 minute, {time}', { time })
          : t('In {n} minutes, {time}', { n: minutes, time })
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

  /**
   * A task whose time to remind of it came, with Done and Tomorrow, which mark it done or move it a day on without the
   * window; clicking it shows it in Tasks.
   */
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

  /**
   * Each morning, what is due today and what is overdue, which a click shows in Tasks' Today.
   */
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
   * News that cannot wait for the window, such as mail that was not sent; in the window the UI shows it itself. On macOS
   * the app's name heads every notification already, so the news is all it says.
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
