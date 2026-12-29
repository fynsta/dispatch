import { accountName } from '../accounts/names.ts'
import { timed } from '../tasks/due.ts'
import { MINUTE_MS } from '../text/dates.ts'
import { clock } from '../text/days.ts'
import { locale, t } from '../text/words.ts'
import { startText, type Glance } from './glance.ts'
import type { Account } from '../api/accounts.ts'
import type { Occurrence } from '../api/calendar.ts'
import type { Summary } from '../api/mail.ts'
import type { TaskFields } from '../api/tasks.ts'
import type { Opening } from '../events.ts'

export type Words = { id?: string; group?: string; title: string; subtitle?: string; body: string; opens?: Opening }

type Named = Pick<Account, 'email' | 'label'>
type Mail = Pick<Summary, 'id' | 'accountId' | 'uid' | 'messageId' | 'from' | 'subject'> & Partial<Glance> & { vip?: boolean; split?: string }

const listed = (names: string[]) => names.slice(0, 3).join(', ') + (names.length > 3 ? t(' and {n} more', { n: names.length - 3 }) : '')

const groupOf = (account: Named, accounts: number) => (accounts > 1 ? { group: accountName(account) } : {})

export const senderOf = ({ from }: Pick<Mail, 'from'>) => from.name || from.address || undefined

export const subjectOf = ({ subject }: Pick<Mail, 'subject'>) => subject || t('(no subject)')

export const mailKey = ({ accountId, uid }: { accountId: string; uid: number }) => `${accountId}/${uid}`

export const inOneBody = ({ subtitle, body }: Pick<Words, 'subtitle' | 'body'>) => [subtitle, body].filter(Boolean).join('\n')

export function mailWords(account: Named, message: Mail, accounts: number): Words {
  const { id, accountId, messageId, split } = message
  const from = senderOf(message) ?? account.email
  const group = groupOf(account, accounts)
  return {
    id: mailKey(message),
    ...group,
    title: message.vip ? `★ ${from}` : from,
    subtitle: [group.group, subjectOf(message)].filter(Boolean).join(' · '),
    body: message.preview ?? '',
    opens: { type: 'open', id, accountId, messageId, ...(split && { split }) },
  }
}

export function manyMailWords(account: Named, messages: Mail[], accounts: number): Words {
  const senders = [...new Set(messages.map(senderOf).filter((sender) => sender !== undefined))]
  return { ...groupOf(account, accounts), title: t('{n} new messages', { n: messages.length }), body: listed(senders) }
}

export const minutesUntil = (start: string, now = new Date()) => Math.round((Date.parse(start) - now.getTime()) / MINUTE_MS)

export function reminderWhen({ start, allDay }: Pick<Occurrence, 'start' | 'allDay'>, now = new Date()) {
  const minutes = minutesUntil(start, now)
  if (allDay || minutes > 60) return startText({ start, allDay }, now)
  const time = clock(new Date(start), { locale })
  if (minutes <= 0) return t('Now, {time}', { time })
  if (minutes === 1) return t('In 1 minute, {time}', { time })
  return t('In {n} minutes, {time}', { n: minutes, time })
}

export function eventWords(occurrence: Pick<Occurrence, 'id' | 'summary' | 'location' | 'start' | 'allDay'>): Words {
  const { id, start, location } = occurrence
  return {
    id: `event/${id}`,
    title: occurrence.summary || t('Untitled event'),
    body: [reminderWhen(occurrence), location].filter(Boolean).join(' · '),
    opens: { type: 'event', id, start },
  }
}

export function taskWords(task: Pick<TaskFields, 'id' | 'title' | 'due' | 'mail'>): Words {
  const due = timed(task.due) ? clock(new Date(task.due!), { locale }) : null
  return {
    id: `task/${task.id}`,
    title: task.title || t('Untitled task'),
    body: [due ? t('Due {time}', { time: due }) : t('Reminder'), task.mail?.subject].filter(Boolean).join(' · '),
    opens: { type: 'task', id: task.id },
  }
}

export function tasksDueWords(due: Pick<TaskFields, 'title'>[]): Words {
  const title = due.length === 1 ? t('1 task due today') : t('{n} tasks due today', { n: due.length })
  return { title, body: listed(due.map((task) => task.title)), opens: { type: 'task' } }
}
