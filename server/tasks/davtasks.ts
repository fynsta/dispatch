import * as caldav from '../calendar/caldav.ts'
import { calendarOf, fileId } from '../calendar/ical.ts'
import { t } from '../text/words.ts'
import { data, type ListRow, type ResourceRow } from './db.ts'
import { changeTodo, newTodo, readTodo, type Patch } from './todos.ts'
import type { Resource } from '../calendar/copy.ts'
import type { Changes, FoundFile, FoundList, FoundTask, SourceFields, SourceTask } from './sources.ts'
import type { CalendarAccount } from '../calendar/caldav.ts'

/*
 * Task lists on an IMAP account's CalDAV server: each task a VTODO, its UID its remote ID, in a resource of the list's
 * collection. Each resource is kept in `resources` (see db.ts) as the server last gave it, with its ETag, so a change is
 * written into what the server has and refused there if another app changed it since. Files are inline ATTACH lines.
 */

export const KEEPS = { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }

export const of = (account: { kind: string } | null) => caldav.of(account as CalendarAccount | null)

export const lists = (account: CalendarAccount): Promise<FoundList[]> => caldav.taskLists(account)

const resourcesOf = (list: Pick<ListRow, 'id'>) => data().prepare('SELECT * FROM resources WHERE list = ?').all(list.id) as ResourceRow[]

/** The tasks a resource holds, as a source reports them. */
function tasksIn(ics: string | null): FoundTask[] {
  const read = ics ? calendarOf(ics) : null
  return (read?.todos ?? [])
    .map((todo) => readTodo(todo, read?.zones))
    .filter((todo) => todo.uid && !todo.cancelled)
    .map(({ uid, cancelled: _, created, attachments, ...todo }) => ({ ...todo, remote: uid, created: created ?? undefined, attachments: attachments.map(({ id, ...file }) => ({ ...file, remote: id })) }))
}

const remotesIn = (resources: (ResourceRow | undefined)[]) => resources.flatMap((r) => tasksIn(r?.ics ?? null).map((task) => task.remote))

/** What changed in a list since its cursor, with its resources stored beside the tasks. */
export async function changes(account: CalendarAccount, list: ListRow): Promise<Changes> {
  const had = new Map(resourcesOf(list).map((r) => [r.href, r]))
  const { cursor, all, changed = [], removed = [] } = await caldav.changes(account, { ...list, etags: Object.fromEntries([...had].map(([href, r]) => [href, r.etag])) } as caldav.Synced)
  const given = all ?? changed
  const tasks = given.flatMap((r) => tasksIn(r.ics))
  const now = new Set(tasks.map((task) => task.remote))
  const store = () => {
    if (all) data().prepare('DELETE FROM resources WHERE list = ?').run(list.id)
    for (const href of removed) data().prepare('DELETE FROM resources WHERE list = ? AND href = ?').run(list.id, href)
    for (const resource of given) keep(list, resource)
  }
  if (all) return { cursor, all: tasks, store }
  const gone = remotesIn([...removed, ...given.map((r) => r.href)].map((href) => had.get(href))).filter((remote) => !now.has(remote))
  return { cursor, changed: tasks, removed: gone, store }
}

/** Stores a resource as the server has it; one that holds no task keeps only its ETag. */
function keep(list: Pick<ListRow, 'id'>, { href, etag, ics }: Resource) {
  data().prepare('INSERT OR REPLACE INTO resources (list, href, etag, ics) VALUES (?, ?, ?, ?)').run(list.id, href, etag ?? null, tasksIn(ics).length ? ics : null)
}

/** The resource that holds the task with UID `remote`, if one does. */
const holder = (list: Pick<ListRow, 'id'>, remote: string) => resourcesOf(list).find((r) => tasksIn(r.ics).some((task) => task.remote === remote))

function holding(list: Pick<ListRow, 'id'>, remote: string) {
  const found = holder(list, remote)
  if (!found?.ics) throw new Error(t('it is no longer there'))
  return found as ResourceRow & { ics: string }
}

const urlOf = (list: ListRow, href: string) => new URL(href, list.remote as string).href

/** Writes `patch` into the task's resource where the server has it, unless another app changed it since. */
async function write(account: CalendarAccount, list: ListRow, task: SourceTask, patch: Patch) {
  const { href, etag, ics } = holding(list, task.remote)
  const changed = changeTodo(ics, task.remote, patch)
  const put = await caldav.put(account, urlOf(list, href), changed, { etag, create: false })
  keep(list, { href, etag: put.etag, ics: changed })
}

export async function create(account: CalendarAccount, list: ListRow, fields: SourceFields) {
  const { uid, ics } = newTodo(fields)
  const href = new URL(caldav.hrefFor(list.remote as string, uid)).pathname
  const { etag } = await caldav.put(account, urlOf(list, href), ics, { create: true })
  keep(list, { href, etag, ics })
  return uid
}

export const update = (account: CalendarAccount, list: ListRow, task: SourceTask, patch: SourceFields) => write(account, list, task, patch)

export async function remove(account: CalendarAccount, list: ListRow, task: SourceTask) {
  const found = holder(list, task.remote)
  if (!found) return
  await caldav.remove(account, urlOf(list, found.href), { etag: found.etag })
  data().prepare('DELETE FROM resources WHERE list = ? AND href = ?').run(list.id, found.href)
}

export const files = async (_account: CalendarAccount, list: ListRow, task: SourceTask): Promise<FoundFile[]> =>
  tasksIn(holding(list, task.remote).ics).find((one) => one.remote === task.remote)?.attachments ?? []

export async function attach(account: CalendarAccount, list: ListRow, task: SourceTask, file: FoundFile & { content: string }) {
  await write(account, list, task, { attach: file })
  return fileId(file.name, file.content)
}

export const detach = (account: CalendarAccount, list: ListRow, task: SourceTask, remote: string) => write(account, list, task, { detach: remote })
