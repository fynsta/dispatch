import { BrowserWindow, Notification, powerMonitor } from 'electron'
import { language, t } from '../server/words.js'

const mac = process.platform === 'darwin'

// A mail notification's buttons, in order, and what each does to its message (see the server's `mailAction`).
const MAIL_ACTIONS = [
  { text: () => t('Done'), action: 'done', failed: (words) => t('“{subject}” could not be marked done: {error}', words) },
  { text: () => t('Snooze'), action: 'snooze', failed: (words) => t('“{subject}” could not be snoozed: {error}', words) },
  { text: () => t('Delete'), action: 'delete', failed: (words) => t('“{subject}” could not be deleted: {error}', words) },
]

const keyOf = (item) => item && `${item.accountId}/${item.uid}`

// Nobody has used the keyboard or the mouse for this long, in seconds, as with the Mac asleep, its lid shut.
const AWAY = 120

/**
 * The notifications of new mail, events, tasks and alerts. `show` brings Dispatch forward with what to open, `server()`
 * is the server running, and `open` opens a meeting's link as a link in mail would.
 */
export function notifier({ show, server, open }) {
  // Notifications are kept until they close: one that is collected takes its buttons' handlers with it.
  const notifications = new Set()
  // The notification shown for each message, by account and UID, to take back once it is read.
  const mailNotifications = new Map()
  // Reminders that came while nobody was at the computer, by occurrence, and the loop that waits for someone to be.
  const missed = new Map()
  let waiting = null

  /**
   * A notification per new message while Dispatch is in the background; one for all of them when many come at once. A
   * message's shows its subject and the start of its text (on macOS the subject as its subtitle), and has Done, Snooze and
   * Delete, and Reply, which writes the reply into a reply in the window and sends it as the composer does, after the delay
   * in which Z takes it back. It goes once the message is read or leaves the inbox (`withdraw`). Without `sound` it comes
   * quietly, as Settings → Notifications may say.
   */
  function notify(account, messages, { sound = true } = {}) {
    if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
    const shown =
      messages.length > 3
        ? [{ title: t('{n} new messages', { n: messages.length }), body: account.email }]
        : messages.map((m) => {
            const subject = m.subject || t('(no subject)')
            const from = m.from.name || m.from.address || account.email
            const title = m.vip ? `★ ${from}` : from
            return mac ? { title, subtitle: subject, body: m.preview ?? '', message: m } : { title, body: [subject, m.preview].filter(Boolean).join('\n'), message: m }
          })
    for (const { title, subtitle, body, message } of shown) {
      const notification = new Notification({
        title,
        ...(subtitle && { subtitle }),
        body,
        silent: !sound,
        ...(message && { actions: MAIL_ACTIONS.map(({ text }) => ({ type: 'button', text: text() })), hasReply: true, replyPlaceholder: t('Reply') }),
      })
      const item = message && { accountId: message.accountId, folder: message.folder, uid: message.uid, messageId: message.messageId }
      const subject = message && (message.subject || t('(no subject)'))
      // Clicking brings Dispatch forward and opens the message, in the split of the inbox it went to if any.
      notification.on('click', () => show(message && { type: 'open', id: message.id, accountId: message.accountId, messageId: message.messageId, ...(message.split && { split: message.split }) }))
      notification.on('action', ({ actionIndex }) => MAIL_ACTIONS[actionIndex] && mailAction({ ...item, threadId: message.threadId ?? null }, MAIL_ACTIONS[actionIndex], subject))
      notification.on('reply', ({ reply }) => reply.trim() && show({ type: 'reply', item, text: reply }))
      notification.on('close', () => (notifications.delete(notification), mailNotifications.get(keyOf(item)) === notification && mailNotifications.delete(keyOf(item))))
      notifications.add(notification)
      if (message) mailNotifications.set(keyOf(item), notification)
      notification.show()
    }
  }

  /** Takes back the notification of a message read, here or anywhere else, or gone from the inbox. */
  function withdraw(accountId, uid) {
    const notification = mailNotifications.get(keyOf({ accountId, uid }))
    if (!notification) return
    mailNotifications.delete(keyOf({ accountId, uid }))
    notification.close()
  }

  /** Done, Snooze or Delete from a notification: without the window, which then shows the inbox without the message. */
  async function mailAction(item, { action, failed }, subject) {
    try {
      await server().mailAction(item, action)
    } catch (e) {
      alert(failed({ subject, error: e.message }))
    }
  }

  /**
   * A reminder of an event about to start, even with the window in front, as a meeting is worth looking up for. One held
   * online has Join, which opens its link, and each has Snooze, which reminds again five minutes on; clicking it shows the
   * event in the calendar. One that came while nobody was at the computer, as when it woke for a moment with its lid
   * shut, comes again once someone is, if the event hasn't ended.
   */
  function remind(occurrence, { sound = true } = {}) {
    if (!Notification.isSupported()) return
    missed.get(occurrence.id)?.notification.close()
    missed.delete(occurrence.id)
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
    const buttons = [...(occurrence.meeting ? [{ text: t('Join'), run: () => open(occurrence.meeting) }] : []), { text: t('Snooze'), run: () => server().snoozeReminder(occurrence) }]
    const notification = new Notification({
      title: occurrence.summary || t('Untitled event'),
      body: [when, occurrence.location].filter(Boolean).join(' · '),
      silent: !sound,
      actions: buttons.map(({ text }) => ({ type: 'button', text })),
    })
    const seen = () => missed.get(occurrence.id)?.notification === notification && missed.delete(occurrence.id)
    notification.on('click', () => (seen(), show({ type: 'event', id: occurrence.id, start: occurrence.start })))
    notification.on('action', ({ actionIndex }) => (seen(), buttons[actionIndex]?.run()))
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
    if (powerMonitor.getSystemIdleTime() < AWAY) return
    missed.set(occurrence.id, { notification, occurrence, sound })
    waiting ??= setInterval(() => {
      if (powerMonitor.getSystemIdleTime() >= AWAY) return
      clearInterval(waiting)
      waiting = null
      const again = [...missed.values()]
      missed.clear()
      for (const { notification, occurrence, sound } of again) {
        notification.close()
        if (Date.parse(occurrence.end) > Date.now()) remind(occurrence, { sound })
      }
    }, 10_000)
  }

  /**
   * A task whose time to remind of it came, with Done and Tomorrow, which mark it done or move it a day on without the
   * window; clicking it shows it in Tasks.
   */
  function remindTask(task, { sound = true } = {}) {
    if (!Notification.isSupported()) return
    const due = task.due && task.due.length > 10 ? new Date(task.due).toLocaleTimeString(language() === 'de' ? 'de' : undefined, { hour: 'numeric', minute: '2-digit' }) : null
    const notification = new Notification({
      title: task.title || t('Untitled task'),
      body: [due ? t('Due {time}', { time: due }) : t('Reminder'), task.mail?.subject].filter(Boolean).join(' · '),
      silent: !sound,
      actions: [
        { type: 'button', text: t('Done') },
        { type: 'button', text: t('Tomorrow') },
      ],
    })
    notification.on('click', () => show({ type: 'task', id: task.id }))
    notification.on('action', ({ actionIndex }) =>
      server()
        .taskAction(task.id, actionIndex === 0 ? 'done' : 'tomorrow')
        .catch((e) => alert(t('“{title}” could not be changed: {error}', { title: task.title, error: e.message }))),
    )
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
  }

  /** Each morning, what is due today and what is overdue, which a click shows in Tasks' Today. */
  function tasksDue(due, { sound = true } = {}) {
    if (!Notification.isSupported()) return
    const notification = new Notification({
      title: due.length === 1 ? t('1 task due today') : t('{n} tasks due today', { n: due.length }),
      body: due
        .slice(0, 3)
        .map((t) => t.title)
        .join(', ') + (due.length > 3 ? t(' and {n} more', { n: due.length - 3 }) : ''),
      silent: !sound,
    })
    notification.on('click', () => show({ type: 'task' }))
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
  }

  /** News that cannot wait for the window, such as mail that was not sent; in the window the UI shows it itself. */
  function alert(text) {
    if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
    const notification = new Notification({ title: 'Dispatch', body: text })
    notification.on('click', () => show())
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
  }

  return { notify, withdraw, remind, remindTask, tasksDue, alert }
}
