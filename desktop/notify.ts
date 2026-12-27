import { BrowserWindow, clipboard, Notification, powerMonitor } from 'electron'
import { locale, t } from '../server/text/words.ts'
import { clock } from '../server/text/days.ts'
import { startText, type Glance } from '../server/system/glance.ts'
import { ONE_BY_ONE } from '../server/system/notifications.ts'
import type { Reminder } from '../server/system/reminding.ts'
import { timed } from '../server/tasks/due.ts'
import { accountName } from '../server/accounts/names.ts'
import { iconMaker } from './icons.ts'
import type { Summary } from '../server/api/mail.ts'
import type { Occurrence } from '../server/api/calendar.ts'
import type { TaskFields } from '../server/api/tasks.ts'
import type { ServerEvent } from '../server/events.ts'
import type { Conversation } from '../server/api/mail.ts'
import type { Account } from '../server/api/accounts.ts'
import { MINUTE_MS, SECOND_MS } from '../server/text/dates.ts'

const mac = process.platform === 'darwin'

export type Failure = { subject: string; error: string }
export type MailAction = { text: () => string; action: string; failed: (words: Failure) => string }

const DONE: MailAction = { text: () => t('Done'), action: 'done', failed: (words) => t('“{subject}” could not be marked done: {error}', words) }

const MAIL_ACTIONS: MailAction[] = [
  DONE,
  { text: () => t('Snooze'), action: 'snooze', failed: (words) => t('“{subject}” could not be snoozed: {error}', words) },
  { text: () => t('Delete'), action: 'delete', failed: (words) => t('“{subject}” could not be deleted: {error}', words) },
]

const keyOf = (item: { accountId: string; uid: number }) => `${item.accountId}/${item.uid}`

const listed = (names: string[]) => names.slice(0, 3).join(', ') + (names.length > 3 ? t(' and {n} more', { n: names.length - 3 }) : '')

const AWAY = 120

type Sound = { sound?: boolean; tone?: string }
type Arrived = Summary & Partial<Glance> & { vip?: boolean; split?: string; onScreen?: boolean }
type Button = { text: string; run: () => unknown }
type RemindedTask = TaskFields & { color?: string | null }

const senderOf = ({ from }: Arrived) => from.name || from.address || undefined

const minutesUntil = (start: string, now = new Date()) => Math.round((Date.parse(start) - now.getTime()) / MINUTE_MS)

export function reminderWhen({ start, allDay }: Pick<Occurrence, 'start' | 'allDay'>, now = new Date()) {
  const minutes = minutesUntil(start, now)
  if (allDay || minutes > 60) return startText({ start, allDay }, now)
  const time = clock(new Date(start), { locale })
  if (minutes <= 0) return t('Now, {time}', { time })
  if (minutes === 1) return t('In 1 minute, {time}', { time })
  return t('In {n} minutes, {time}', { n: minutes, time })
}

export function notifier({
  show,
  server,
  open,
  inPage,
}: {
  show: (event?: ServerEvent | null) => void
  server: () => Record<string, any>
  open: (url: string) => void
  inPage?: ((options: Electron.NotificationConstructorOptions) => Notification) | null
}) {
  const notifications: Set<Notification> = new Set()
  const mailNotifications: Map<string, Notification> = new Map()
  const coming: Set<string> = new Set()
  const drawn = iconMaker((address) => server().pictureOf(address))
  const missed: Map<string, { notification: Notification; occurrence: Reminder; sound: Sound }> = new Map()
  let waiting: NodeJS.Timeout | null = null

  async function notify(account: Account, arrived: Arrived[], { accounts = 1, ...sound }: Sound & { accounts?: number } = {}) {
    const messages = BrowserWindow.getFocusedWindow() ? arrived.filter((m) => !m.onScreen) : arrived
    if (!messages.length || !Notification.isSupported()) return
    const group = accounts > 1 ? { groupTitle: accountName(account) } : {}
    if (messages.length > ONE_BY_ONE) {
      const senders = [...new Set(messages.map(senderOf).filter((sender) => sender !== undefined))]
      put({ groupId: account.id, ...group, title: t('{n} new messages', { n: messages.length }), body: listed(senders) }, sound, () => show())
      return
    }
    for (const message of messages) coming.add(keyOf(message))
    const icons = await Promise.all(messages.map((message) => senderOf(message) && drawn.person(message.from)))
    messages.forEach((message, i) => coming.delete(keyOf(message)) && notifyOf(message, account, { ...group, ...(icons[i] && { icon: icons[i] }) }, sound))
  }

  function notifyOf(message: Arrived, account: Account, look: Pick<Electron.NotificationConstructorOptions, 'groupTitle' | 'icon'>, sound: Sound) {
    const { id, accountId, folder, uid, messageId, threadId, parents, preview, split } = message
    const item = { accountId, folder, uid, messageId }
    const conversation = { items: [item], ids: [messageId, ...(parents ?? [])].filter((id) => id !== null), threadId: threadId ?? null }
    const from = senderOf(message) ?? account.email
    const subject = message.subject || t('(no subject)')
    const heading = [look.groupTitle, subject].filter(Boolean).join(' · ')
    const notification = put(
      {
        id: keyOf(item),
        groupId: `${accountId}/${threadId ?? messageId ?? uid}`,
        ...look,
        title: message.vip ? `★ ${from}` : from,
        ...(mac ? { subtitle: heading, body: preview ?? '' } : { body: [heading, preview].filter(Boolean).join('\n') }),
        hasReply: true,
        replyPlaceholder: t('Reply'),
      },
      sound,
      () => show({ type: 'open', id, accountId, messageId, ...(split && { split }) }),
      [
        ...ownButtons(message),
        ...MAIL_ACTIONS.map((action) => ({ text: action.text(), run: () => (action === DONE ? markDone(conversation, subject, account) : mailAction(conversation, action, subject)) })),
      ],
    )
    notification.on('close', () => mailNotifications.get(keyOf(item)) === notification && mailNotifications.delete(keyOf(item)))
    notification.on('reply', ({ reply }) => reply.trim() && show({ type: 'reply', item, text: reply }))
    mailNotifications.set(keyOf(item), notification)
  }

  function ownButtons({ code, original, accountId }: Arrived): Button[] {
    if (code) return [{ text: t('Copy code'), run: () => clipboard.writeText(code) }]
    if (original) return [{ text: t('Find message'), run: () => show({ type: 'open', id: '', accountId, messageId: original }) }]
    return []
  }

  function withdraw(accountId: string, uid: number) {
    coming.delete(keyOf({ accountId, uid }))
    const notification = mailNotifications.get(keyOf({ accountId, uid }))
    if (!notification) return
    mailNotifications.delete(keyOf({ accountId, uid }))
    notification.close()
  }

  const attempt = (work: () => Promise<unknown>, { failed }: MailAction, subject: string) => work().catch((e: Error) => alert(failed({ subject, error: e.message })))

  const mailAction = (conversation: Conversation, action: MailAction, subject: string) => attempt(() => server().mailAction(conversation, action.action), action, subject)

  const markDone = (conversation: Conversation, subject: string, account: Account) =>
    attempt(
      async () => {
        if (await server().hasDoneFolder(conversation.items[0])) await server().mailAction(conversation, DONE.action)
        else askForDoneFolder(conversation, subject, account)
      },
      DONE,
      subject,
    )

  function askForDoneFolder(conversation: Conversation, subject: string, account: Account) {
    const makeAndMarkDone = async () => {
      await server().makeDoneFolder(account.id)
      await server().mailAction(conversation, DONE.action)
    }
    put(
      { title: t('Make a Done folder for {accounts}?', { accounts: accountName(account) }), body: t('It’s called “Archive” in other mail apps.') },
      { sound: false },
      () => show({ type: 'open', id: '', accountId: account.id, messageId: conversation.items[0].messageId }),
      [{ text: t('Make folder'), run: () => attempt(makeAndMarkDone, DONE, subject) }],
    )
  }

  async function remind(occurrence: Reminder, sound: Sound = {}) {
    if (!Notification.isSupported()) return
    const { id, start, allDay, meeting, location } = occurrence
    missed.get(id)?.notification.close()
    missed.delete(id)
    const icon = await drawn.event(occurrence)
    const seen = () => missed.get(id)?.notification === notification && missed.delete(id)
    const notification = put(
      {
        id: `event/${id}`,
        title: occurrence.summary || t('Untitled event'),
        body: [reminderWhen(occurrence), location].filter(Boolean).join(' · '),
        ...(icon && { icon }),
        ...(!allDay && minutesUntil(start) <= 0 && { timeoutType: 'never', urgency: 'critical' }),
      },
      sound,
      () => (seen(), show({ type: 'event', id, start })),
      [...(meeting ? [{ text: t('Join'), run: () => (seen(), open(meeting)) }] : []), { text: t('Snooze'), run: () => (seen(), server().snoozeReminder(occurrence)) }],
    )
    if (powerMonitor.getSystemIdleTime() < AWAY) return
    missed.set(id, { notification, occurrence, sound })
    remindAgainOnReturn()
  }

  function remindAgainOnReturn() {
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
    }, 10 * SECOND_MS)
  }

  async function remindTask(task: RemindedTask, sound: Sound = {}) {
    if (!Notification.isSupported()) return
    const due = timed(task.due) ? clock(new Date(task.due!), { locale }) : null
    const icon = await drawn.task(task)
    const change = (action: 'done' | 'tomorrow') =>
      server()
        .taskAction(task.id, action)
        .catch((e: Error) => alert(t('“{title}” could not be changed: {error}', { title: task.title, error: e.message })))
    put(
      {
        id: `task/${task.id}`,
        title: task.title || t('Untitled task'),
        body: [due ? t('Due {time}', { time: due }) : t('Reminder'), task.mail?.subject].filter(Boolean).join(' · '),
        ...(icon && { icon }),
      },
      sound,
      () => show({ type: 'task', id: task.id }),
      [
        { text: t('Done'), run: () => change('done') },
        { text: t('Tomorrow'), run: () => change('tomorrow') },
      ],
    )
  }

  async function tasksDue(due: RemindedTask[], sound: Sound = {}) {
    if (!Notification.isSupported()) return
    const icon = await drawn.task({})
    const title = due.length === 1 ? t('1 task due today') : t('{n} tasks due today', { n: due.length })
    put({ title, body: listed(due.map((task) => task.title)), ...(icon && { icon }) }, sound, () => show({ type: 'task' }))
  }

  function alert(text: string) {
    if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
    // macOS already heads every notification with the app name.
    put({ title: mac ? '' : 'Dispatch', body: text }, {}, () => show())
  }

  function put(look: Electron.NotificationConstructorOptions, { sound = true, tone }: Sound, onClick: () => void, buttons: Button[] = []) {
    const options = buttons.length ? { ...look, actions: buttons.map(({ text }) => ({ type: 'button' as const, text })) } : look
    const notification = inPage ? inPage(options) : new Notification({ ...options, silent: !sound, ...(sound && tone && { sound: tone }) })
    notification.on('click', onClick)
    notification.on('action', ({ actionIndex }) => buttons[actionIndex]?.run())
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
    return notification
  }

  return { notify, withdraw, remind, remindTask, tasksDue, alert }
}
