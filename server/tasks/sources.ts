// Where a list's tasks come from: the account it is in, the source that reads and writes it, and whether it can be written.
import { listAccounts } from '../accounts/accounts.ts'
import * as caldav from '../calendar/caldav.ts'
import { t } from '../words.ts'
import { LOCAL, listRow } from './db.ts'
import * as gtasks from './gtasks.ts'
import * as mstodo from './mstodo.ts'
import * as reminders from './reminders.ts'

/** The source of Reminders' lists, which tasks.js takes as an account's. */
export const REMINDERS = 'reminders'

export type Account = import('../calendar/caldav.ts').CalendarAccount
export type RemindersAccount = { id: string; kind: 'reminders'; tasks: boolean }
export type TaskAccount = Account | RemindersAccount
export type ListRow = import('./db.ts').ListRow
export type FoundList = { remote: string; name: string; color: string | null; writable: boolean }
/** A task's file as a source lists it, `content` its bytes in base64 where it gives them.
 */
export type FoundFile = { remote?: string | null; name: string; type: string; size: number; content?: string }
/**
 * A task as a source gives it (see tasks.js).
 */
export type FoundTask = { remote: string; parent: string | null; title: string; notes?: string; due?: string | null; important?: boolean; done?: string | null; created?: string; remind?: string | null; repeat?: string | null; messageId?: string | null; subject?: string | null; assigned?: boolean; attachments?: FoundFile[]; steps?: FoundTask[] }
export type Changes = { cursor?: string | null; all?: FoundTask[]; changed?: FoundTask[]; removed?: string[] }
/** What a source makes a task of or changes it by: `parent` its parent's ID there.
 */
export type SourceFields = import('./tasks.ts').Fields & { messageId?: string | null; subject?: string | null }
export type SourceTask = { remote: string; parent?: string | null }
/**
 * Google's, Microsoft's or Reminders' tasks (see tasks.js); To Do's alone keep files.
 */
export type Source = {
KEEPS: import('../api/tasks.js').TaskList['keeps']
LARGEST?: number
reparents?: boolean
of(account: TaskAccount|null): boolean
lists(account: TaskAccount): Promise<FoundList[]>
changes(account: TaskAccount,list: ListRow): Promise<Changes>
create(account: TaskAccount,list: ListRow,fields: SourceFields): Promise<string>
update(account: TaskAccount,list: ListRow,task: SourceTask,patch: SourceFields): Promise<void>
remove(account: TaskAccount,list: ListRow,task: SourceTask): Promise<void>
files?(account: TaskAccount,list: ListRow,task: SourceTask): Promise<FoundFile[]>
attach?(account: TaskAccount,list: ListRow,task: SourceTask,file: FoundFile&{ content: string} ): Promise<string>
detach?(account: TaskAccount,list: ListRow,task: SourceTask,remote: string): Promise<void>
download?(account: TaskAccount,list: ListRow,task: SourceTask,remote: string): Promise<string>
}

/**
 * Google's, Microsoft's and Reminders' sources, by the kind of account.
 */
export const SOURCES: Record<string, Source> = { google: gtasks, microsoft: mstodo, reminders }

let remindersShown = false
/**
 * Shows Reminders' tasks, as an account's, or no longer (see showReminders in syncing.js).
 */
export const setRemindersShown = (shown: unknown) => (remindersShown = Boolean(shown))
/**
 * Reminders as an account, which shows its tasks while Settings says so.
 */
export const remindersAccount = (): RemindersAccount => ({ id: REMINDERS, kind: 'reminders', tasks: remindersShown })
export const accountOf = (source: string): TaskAccount | null => (source === REMINDERS ? remindersAccount() : (listAccounts().find((a: Account) => a.id === source) ?? null))

/**
 * Where a list's tasks come from: 'local', 'caldav', 'google', 'microsoft' or 'reminders'; null for an account that no
 * longer shows them.
 */
export function kindOf(list: Pick<ListRow, 'source'>): import('../api/tasks.js').TaskList['kind'] | null {
  if (list.source === LOCAL) return LOCAL
  const account = accountOf(list.source)
  if (!account) return null
  if (account.kind === 'password' && caldav.of(account)) return 'caldav'
  return SOURCES[account.kind]?.of(account) ? (account.kind as 'google' | 'microsoft' | 'reminders') : null
}

/**
 * A list that tasks can be written to, with the account it is in and the source that writes it (null for this Mac's and
 * CalDAV's, which are written here); throws for one that can't be.
 */
export function writerFor(id: string): { list: ListRow; account: null; source: null } | { list: ListRow; account: TaskAccount; source: Source | null } {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  const kind = kindOf(list)
  if (kind === LOCAL) return { list, account: null, source: null }
  const account = accountOf(list.source)
  if (!kind || !account || !list.writable) throw new Error(t('{name} cannot be changed from Dispatch.', { name: list.name }))
  return { list, account, source: SOURCES[kind] ?? null }
}
