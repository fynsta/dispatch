// Resolves where a list's tasks come from: its account, the source that reads and writes it, and whether it is writable.
import { listAccounts } from '../accounts/accounts.ts'
import * as caldav from '../calendar/caldav.ts'
import { t } from '../words.ts'
import { LOCAL, listRow, type ListRow } from './db.ts'
import * as gtasks from './gtasks.ts'
import * as mstodo from './mstodo.ts'
import * as reminders from './reminders.ts'
import type { CalendarAccount } from '../calendar/caldav.ts'
import type { Fields } from './tasks.ts'
import type { TaskList } from '../api/tasks.js'

/** Source ID of Reminders' lists; tasks treat it like an account ID. */
export const REMINDERS = 'reminders'

export type Account = CalendarAccount
export type RemindersAccount = { id: string; kind: 'reminders'; tasks: boolean }
export type TaskAccount = Account | RemindersAccount
export type FoundList = { remote: string; name: string; color: string | null; writable: boolean }
/** A file as a source lists it; `content` is base64 when the source includes the bytes. */
export type FoundFile = { remote?: string | null; name: string; type: string; size: number; content?: string }
export type FoundTask = { remote: string; parent: string | null; title: string; notes?: string; due?: string | null; important?: boolean; done?: string | null; created?: string; remind?: string | null; repeat?: string | null; messageId?: string | null; subject?: string | null; assigned?: boolean; attachments?: FoundFile[]; steps?: FoundTask[] }
export type Changes = { cursor?: string | null; all?: FoundTask[]; changed?: FoundTask[]; removed?: string[] }
/** Fields a source creates or updates a task from; `parent` is the parent's remote ID. */
export type SourceFields = Fields & { messageId?: string | null; subject?: string | null }
export type SourceTask = { remote: string; parent?: string | null }
/** The interface of the Google, Microsoft and Reminders task sources; only To Do keeps files. */
export type Source = {
KEEPS: TaskList['keeps']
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

/** Sources by account kind. */
export const SOURCES: Record<string, Source> = { google: gtasks, microsoft: mstodo, reminders }

let remindersShown = false
/** Sets whether Reminders' tasks are shown (see showReminders in syncing.ts). */
export const setRemindersShown = (shown: unknown) => (remindersShown = Boolean(shown))
/** Reminders as a stand-in account; it shows tasks while Settings enables it. */
export const remindersAccount = (): RemindersAccount => ({ id: REMINDERS, kind: 'reminders', tasks: remindersShown })
export const accountOf = (source: string): TaskAccount | null => (source === REMINDERS ? remindersAccount() : (listAccounts().find((a: Account) => a.id === source) ?? null))

/** A list's kind: 'local', 'caldav', 'google', 'microsoft' or 'reminders'; null when its account no longer shows tasks. */
export function kindOf(list: Pick<ListRow, 'source'>): TaskList['kind'] | null {
  if (list.source === LOCAL) return LOCAL
  const account = accountOf(list.source)
  if (!account) return null
  if (account.kind === 'password' && caldav.of(account)) return 'caldav'
  return SOURCES[account.kind]?.of(account) ? (account.kind as 'google' | 'microsoft' | 'reminders') : null
}

/**
 * A writable list with its account and the source that writes it (source is null for local and CalDAV lists, which
 * tasks.ts writes itself). Throws when the list is missing or not writable.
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
