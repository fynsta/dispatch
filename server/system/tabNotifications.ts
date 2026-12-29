import { ONE_BY_ONE } from './notifications.ts'
import { eventWords, inOneBody, mailWords, manyMailWords, tasksDueWords, taskWords, type Words } from './notificationWords.ts'
import type { Running } from '../running.ts'
import type { Tell } from '../events.ts'

type Shown = Required<Pick<Running, 'onNewMail' | 'onReminder' | 'onTaskReminder' | 'onTasksDue'>>

export function tabNotifications(tell: Tell, heard: () => boolean): Shown {
  const show = ({ id, title, opens, ...words }: Words, { sound }: { sound: boolean }, onScreen = false) => {
    if (heard()) tell({ type: 'notification', ...(id && { id }), title, body: inOneBody(words), silent: !sound, ...(onScreen && { onScreen }), ...(opens && { opens }) })
  }
  return {
    onNewMail: (account, messages, { accounts, ...sound }) => {
      if (messages.length > ONE_BY_ONE) return show(manyMailWords(account, messages, accounts), sound, messages.every((message) => message.onScreen))
      for (const message of messages) show(mailWords(account, message, accounts), sound, message.onScreen)
    },
    onReminder: (reminder, sound) => show(eventWords(reminder), sound),
    onTaskReminder: (task, sound) => show(taskWords(task), sound),
    onTasksDue: (due, sound) => show(tasksDueWords(due), sound),
  }
}
