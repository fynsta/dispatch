import { BrowserWindow, clipboard, Notification, powerMonitor } from 'electron'
import { t } from '../server/text/words.ts'
import type { Glance } from '../server/system/glance.ts'
import { ONE_BY_ONE } from '../server/system/notifications.ts'
import { eventWords, inOneBody, mailKey, mailWords, manyMailWords, minutesUntil, senderOf, subjectOf, tasksDueWords, taskWords, type Words } from '../server/system/notificationWords.ts'
import type { Reminder } from '../server/system/reminding.ts'
import { accountName } from '../server/accounts/names.ts'
import { iconMaker } from './icons.ts'
import type { Summary } from '../server/api/mail.ts'
import type { TaskFields } from '../server/api/tasks.ts'
import type { ServerEvent } from '../server/events.ts'
import type { Conversation } from '../server/api/mail.ts'
import type { Account } from '../server/api/accounts.ts'
import { SECOND_MS } from '../server/text/dates.ts'

const mac = process.platform === 'darwin'

export type Failure = { subject: string; error: string }
export type MailAction = { text: () => string; action: string; failed: (words: Failure) => string }

const DONE: MailAction = { text: () => t('Done'), action: 'done', failed: (words) => t('“{subject}” could not be marked done: {error}', words) }

const MAIL_ACTIONS: MailAction[] = [
  DONE,
  { text: () => t('Snooze'), action: 'snooze', failed: (words) => t('“{subject}” could not be snoozed: {error}', words) },
  { text: () => t('Delete'), action: 'delete', failed: (words) => t('“{subject}” could not be deleted: {error}', words) },
]

const AWAY = 120

type Sound = { sound?: boolean; tone?: string }
type Arrived = Summary & Partial<Glance> & { vip?: boolean; split?: string; onScreen?: boolean }
type Button = { text: string; run: () => unknown }
type RemindedTask = TaskFields & { color?: string | null }

const lookOf = ({ opens, group, subtitle, ...words }: Words): Electron.NotificationConstructorOptions => ({
  ...words,
  ...(group && { groupTitle: group }),
  ...(mac && subtitle ? { subtitle } : { body: inOneBody({ subtitle, body: words.body }) }),
})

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
    if (messages.length > ONE_BY_ONE) {
      put({ groupId: account.id, ...lookOf(manyMailWords(account, messages, accounts)) }, sound, () => show())
      return
    }
    for (const message of messages) coming.add(mailKey(message))
    const icons = await Promise.all(messages.map((message) => senderOf(message) && drawn.person(message.from)))
    messages.forEach((message, i) => coming.delete(mailKey(message)) && notifyOf(message, account, { words: mailWords(account, message, accounts), icon: icons[i] }, sound))
  }

  function notifyOf(message: Arrived, account: Account, { words, icon }: { words: Words; icon?: Electron.NativeImage | '' }, sound: Sound) {
    const { accountId, folder, uid, messageId, threadId, parents } = message
    const item = { accountId, folder, uid, messageId }
    const conversation = { items: [item], ids: [messageId, ...(parents ?? [])].filter((id) => id !== null), threadId: threadId ?? null }
    const subject = subjectOf(message)
    const notification = put(
      {
        groupId: `${accountId}/${threadId ?? messageId ?? uid}`,
        ...lookOf(words),
        ...(icon && { icon }),
        hasReply: true,
        replyPlaceholder: t('Reply'),
      },
      sound,
      () => show(words.opens),
      [
        ...ownButtons(message),
        ...MAIL_ACTIONS.map((action) => ({ text: action.text(), run: () => (action === DONE ? markDone(conversation, subject, account) : mailAction(conversation, action, subject)) })),
      ],
    )
    notification.on('close', () => mailNotifications.get(mailKey(item)) === notification && mailNotifications.delete(mailKey(item)))
    notification.on('reply', ({ reply }) => reply.trim() && show({ type: 'reply', item, text: reply }))
    mailNotifications.set(mailKey(item), notification)
  }

  function ownButtons({ code, original, accountId }: Arrived): Button[] {
    if (code) return [{ text: t('Copy code'), run: () => clipboard.writeText(code) }]
    if (original) return [{ text: t('Find message'), run: () => show({ type: 'open', id: '', accountId, messageId: original }) }]
    return []
  }

  function withdraw(accountId: string, uid: number) {
    coming.delete(mailKey({ accountId, uid }))
    const notification = mailNotifications.get(mailKey({ accountId, uid }))
    if (!notification) return
    mailNotifications.delete(mailKey({ accountId, uid }))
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
    const { id, start, allDay, meeting } = occurrence
    const words = eventWords(occurrence)
    missed.get(id)?.notification.close()
    missed.delete(id)
    const icon = await drawn.event(occurrence)
    const seen = () => missed.get(id)?.notification === notification && missed.delete(id)
    const notification = put(
      {
        ...lookOf(words),
        ...(icon && { icon }),
        ...(!allDay && minutesUntil(start) <= 0 && { timeoutType: 'never', urgency: 'critical' }),
      },
      sound,
      () => (seen(), show(words.opens)),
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
    const words = taskWords(task)
    const icon = await drawn.task(task)
    const change = (action: 'done' | 'tomorrow') =>
      server()
        .taskAction(task.id, action)
        .catch((e: Error) => alert(t('“{title}” could not be changed: {error}', { title: task.title, error: e.message })))
    put({ ...lookOf(words), ...(icon && { icon }) }, sound, () => show(words.opens), [
      { text: t('Done'), run: () => change('done') },
      { text: t('Tomorrow'), run: () => change('tomorrow') },
    ])
  }

  async function tasksDue(due: RemindedTask[], sound: Sound = {}) {
    if (!Notification.isSupported()) return
    const icon = await drawn.task({})
    const words = tasksDueWords(due)
    put({ ...lookOf(words), ...(icon && { icon }) }, sound, () => show(words.opens))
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
