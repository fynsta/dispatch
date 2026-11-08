// Resolves where a list's tasks come from: its account, the source that reads and writes it, and whether it is writable.
import { listAccounts } from '../accounts/accounts.ts'
import { t } from '../text/words.ts'
import * as davtasks from './davtasks.ts'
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
/** `stamp` is the source's mark of the list that changes when a task in it is added, moved, ticked off or deleted. */
export type FoundList = { remote: string; name: string; color: string | null; writable: boolean; stamp?: string | null }
/** A file as a source lists it; `content` is base64 when the source includes the bytes. */
export type FoundFile = { remote?: string | null; name: string; type: string; size: number; content?: string }
export type FoundTask = { remote: string; parent: string | null; title: string; notes?: string; due?: string | null; important?: boolean; done?: string | null; created?: string; remind?: string | null; repeat?: string | null; messageId?: string | null; subject?: string | null; assigned?: boolean; attachments?: FoundFile[]; steps?: FoundTask[] }
/** What changed in a list; `store` keeps the source's own record of what it fetched, with the tasks. */
export type Changes = { cursor?: string | null; all?: FoundTask[]; changed?: FoundTask[]; removed?: string[]; store?: () => void }
/** Fields a source creates or updates a task from; `parent` is the parent's remote ID. */
export type SourceFields = Fields & { messageId?: string | null; subject?: string | null }
export type SourceTask = { remote: string; parent?: string | null }
/** The interface of the CalDAV, Google, Microsoft and Reminders task sources; `files` and on are for those that keep files. */
export type Source = {
KEEPS: TaskList['keeps']
LARGEST?: number
reparents?: boolean
/** Makes the next of a repeating task itself when one is ticked off. */
repeatsItself?: boolean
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

/** Sources by the kind of list they keep. */
export const SOURCES: Record<Exclude<TaskList['kind'], typeof LOCAL>, Source> = { caldav: davtasks, google: gtasks, microsoft: mstodo, reminders }

const kindsOf = Object.entries(SOURCES) as [keyof typeof SOURCES, Source][]

/** The kind of list the account keeps tasks in, and its source; null when it shows no tasks. */
export function sourceOf(account: TaskAccount | null) {
  const found = kindsOf.find(([, source]) => source.of(account))
  return found ? { kind: found[0], source: found[1] } : null
}

let remindersShown = false
/** Sets whether Reminders' tasks are shown (see showReminders in syncing.ts). */
export const setRemindersShown = (shown: unknown) => (remindersShown = Boolean(shown))
/** Reminders as a stand-in account; it shows tasks while Settings enables it. */
export const remindersAccount = (): RemindersAccount => ({ id: REMINDERS, kind: 'reminders', tasks: remindersShown })
export const accountOf = (source: string): TaskAccount | null => (source === REMINDERS ? remindersAccount() : (listAccounts().find((a: Account) => a.id === source) ?? null))

/** A list's kind: 'local', 'caldav', 'google', 'microsoft' or 'reminders'; null when its account no longer shows tasks. */
export const kindOf = (list: Pick<ListRow, 'source'>): TaskList['kind'] | null => (list.source === LOCAL ? LOCAL : (sourceOf(accountOf(list.source))?.kind ?? null))

/** The source a list is kept in; null for a local list, or one whose account no longer shows tasks. */
export const listSource = (list: Pick<ListRow, 'source'>) => (list.source === LOCAL ? null : (sourceOf(accountOf(list.source))?.source ?? null))

/**
 * A writable list with its account and the source that writes it (both null for a local list, which tasks.ts writes
 * itself). Throws when the list is missing or not writable.
 */
export function writerFor(id: string): { list: ListRow; account: null; source: null } | { list: ListRow; account: TaskAccount; source: Source } {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  if (list.source === LOCAL) return { list, account: null, source: null }
  const account = accountOf(list.source)
  const found = sourceOf(account)
  if (!found || !account || !list.writable) throw new Error(t('{name} cannot be changed from Dispatch.', { name: list.name }))
  return { list, account, source: found.source }
}
