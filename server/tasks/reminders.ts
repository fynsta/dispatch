import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { bracketed, messageOfLink } from '../text/addresses.ts'
import { repeatOf } from '../calendar/rrule.ts'
import { storedSetting } from '../settings.ts'
import { helper } from '../system/helper.ts'
import { t } from '../text/words.ts'
import { byLine } from '../text/lines.ts'
import type { Changes, FoundList, SourceFields, SourceTask, TaskAccount } from './sources.ts'
import type { ListRow } from './db.ts'
import { DONE_SHOWN } from './due.ts'
import { SECOND_MS } from '../text/dates.ts'

const TIMEOUT = 30 * SECOND_MS

type Reminder = { remote: string; title?: string; notes?: string; due?: string; important?: boolean; done?: string; created?: string; remind?: string; repeat?: string; url?: string }

export const KEEPS = { time: true, important: true, steps: false, reminder: true, repeat: true, files: false }

// iCloud keeps Reminders out of CalDAV, so EventKit is the only way in.
const reminders = helper(
  'dispatch-reminders',
  'DISPATCH_REMINDERS_HELPER',
  () => ({
    unreachable: (error) => t('Couldn’t ask Reminders: {error}', { error }),
    slow: t('Reminders took too long to answer.'),
    silent: t('Reminders gave no answer.'),  }),
  TIMEOUT,
)

export const available = reminders.available

export const shown = () => storedSetting<boolean>('reminders') === true && available()

export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'reminders' && account.tasks === true

const launch = reminders.launch

export const run = (command: string, given?: unknown) =>
  reminders.run(command, given).catch((error) => Promise.reject(error.code ? Object.assign(error, { reminders: error.code, status: error.code === 'missing' ? 404 : error.code === 'access' ? 403 : undefined }) : error))

export const status = async () => (await run('status')).access
export const ask = async () => (await run('access')).access

export async function lists(): Promise<FoundList[]> {
  return (await run('lists')).map((l: any) => ({ remote: l.remote, name: l.name || 'Reminders', color: l.color ?? null, writable: l.writable !== false }))
}

// The form Apple's Mail uses, which opens the mail in Mail on the phone.
export const urlOf = (messageId: string) => `message://${encodeURIComponent(bracketed(messageId))}`

export async function changes(_account: TaskAccount, list: ListRow): Promise<Changes> {
  const found: Reminder[] = await run('reminders', { list: list.remote, since: new Date(Date.now() - DONE_SHOWN).toISOString() })
  return {
    cursor: null,
    all: found.map((reminder) => ({
      remote: reminder.remote,
      parent: null,
      title: reminder.title ?? '',
      notes: reminder.notes ?? '',
      due: reminder.due ?? null,
      important: Boolean(reminder.important),
      done: reminder.done ?? null,
      created: reminder.created ?? new Date().toISOString(),
      remind: reminder.remind ?? null,
      repeat: reminder.repeat ? repeatOf(reminder.repeat) : null,
      messageId: messageOfLink(reminder.url),
    })),
  }
}

function fieldsOf(given: SourceFields) {
  const fields: Record<string, unknown> = {}
  for (const name of ['title', 'notes', 'due', 'important', 'done', 'remind', 'repeat'] as const) if (name in given) fields[name] = given[name]
  if (given.messageId) fields.url = urlOf(given.messageId)
  return fields
}

export async function create(_account: TaskAccount, list: ListRow, fields: SourceFields): Promise<string> {
  return (await run('create', { list: list.remote, fields: fieldsOf(fields) })).remote
}

export const reparents = false

export async function update(_account: TaskAccount, _list: ListRow, task: SourceTask, patch: SourceFields) {
  const fields = fieldsOf(patch)
  if (Object.keys(fields).length) await run('update', { remote: task.remote, patch: fields })
}

export async function remove(_account: TaskAccount, _list: ListRow, task: SourceTask) {
  await run('remove', { remote: task.remote })
}

export function watch(onChange: () => void) {
  let child: ChildProcessWithoutNullStreams
  try {
    child = launch(['watch'], { stdio: ['pipe', 'pipe', 'ignore'] })
  } catch {
    return () => {}
  }
  child.on('error', () => {})
  child.stdout.on('data', byLine((line) => line.trim() === 'changed' && onChange()))
  return () => {
    child.stdin.end()
    child.kill()
  }
}
