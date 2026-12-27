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
type Button = { text: string; run: () => void }
type RemindedTask = TaskFields & { color?: string | null }

export function reminderWhen({ start, allDay }: Pick<Occurrence, 'start' | 'allDay'>, now = new Date()) {
  const minutes = Math.round((Date.parse(start) - now.getTime()) / MINUTE_MS)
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

  async function notify(account: Account, arrived: Arrived[], { sound = true, tone, accounts = 1 }: Sound & { accounts?: number } = {}) {
    const messages = BrowserWindow.getFocusedWindow() ? arrived.filter((m) => !m.onScreen) : arrived
    if (!messages.length || !Notification.isSupported()) return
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
        () => show(message && { type: 'open', id: message.id, accountId: message.accountId, messageId: message.messageId, ...(message.split && { split: message.split }) }),
      )
      if (message && item) {
        const subject = message.subject || t('(no subject)')
        notification.on('close', () => mailNotifications.get(keyOf(item)) === notification && mailNotifications.delete(keyOf(item)))
        const conversation = { items: [item], ids: [message.messageId, ...(message.parents ?? [])].filter((id) => id !== null), threadId: message.threadId ?? null }
        notification.on('action', ({ actionIndex }) => {
          if (actionIndex < own.length) return own[actionIndex].run()
          const action = MAIL_ACTIONS[actionIndex - own.length]
          if (action === DONE) markDone(conversation, subject, account)
          else if (action) mailAction(conversation, action, subject)
        })
        notification.on('reply', ({ reply }) => reply.trim() && show({ type: 'reply', item, text: reply }))
        mailNotifications.set(keyOf(item), notification)
      }
    })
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
      {
        title: t('Make a Done folder for {accounts}?', { accounts: accountName(account) }),
        body: t('It’s called “Archive” in other mail apps.'),
        actions: [{ type: 'button', text: t('Make folder') }],
      },
      { sound: false },
      () => show({ type: 'open', id: '', accountId: account.id, messageId: conversation.items[0].messageId }),
    ).on('action', () => attempt(makeAndMarkDone, DONE, subject))
  }

  async function remind(occurrence: Reminder, { sound = true, tone }: Sound = {}) {
    if (!Notification.isSupported()) return
    missed.get(occurrence.id)?.notification.close()
    missed.delete(occurrence.id)
    const icon = await drawn.event(occurrence)
    const minutes = Math.round((Date.parse(occurrence.start) - Date.now()) / MINUTE_MS)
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
    }, 10 * SECOND_MS)
  }

  async function remindTask(task: RemindedTask, { sound = true, tone }: Sound = {}) {
    if (!Notification.isSupported()) return
    const due = timed(task.due) ? clock(new Date(task.due!), { locale }) : null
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
