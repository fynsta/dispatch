/*
 * Queued writes to people (see COPY-FIRST.md): blocking and unblocking, Save to contacts and contact groups. The windows
 * show the change immediately, from settings (who is blocked) or from queued actions laid over the address books
 * (`waitingOf`). The provider write waits in contacts.db (db.ts) and runs right after the answer, in order on each line:
 * an address's blocks, or an account's or address book's contacts. Each kind's work is registered by its own module
 * with `doer`: block.ts, save-contact.ts, groups.ts.
 */
import { CALLED_OFF, queue, standIns } from '../queue.ts'
import { t } from '../text/words.ts'
import { hookable } from '../hookable.ts'
import * as db from './db.ts'
import type { Broadcast } from '../events.js'
import { phrase } from '../text/i18n.ts'

const written = hookable<{ changed: Broadcast; notice: (text: string, alert?: boolean) => void }>({ changed: () => {}, notice: () => {} })
const { hooks } = written
export const onWrite = written.onWrite

/** Tells every window that people data changed. */
export const told = () => hooks.changed({ type: 'people' })

// While the user calls something off, what its doer says of the refusal stays unsaid.
let quiet = false

/** Shows `text` in every window; `alert` when the failure loses something. */
export const say = (text: string, alert = false) => void (quiet || hooks.notice(text, alert))

/** A write waiting for the provider; its `kind`'s doer reads the other fields, which `wait` stored. */
export type NewAction = { kind: string; line: string; made?: string | null; [field: string]: any }

export type Action = NewAction & { id: number }
export type Doer<A> = { run: (action: A) => Promise<unknown>; refused: (action: A, error: Error) => unknown; where: (action: A) => string | null | undefined }

// `run` resolves to the id of what it created, for actions with a stand-in (`made`); `where` names the place in notices.
const doers: Record<string, Doer<any>> = {}

/** Registers how actions of `kind` are done at the provider and what happens when one is refused. */
export const doer = <A>(kind: string, work: Doer<A>) => void (doers[kind] = work)

const ids = standIns()
/** The real id for `id`: the created one's when `id` was a stand-in that has since been made. */
export const current = ids.current

const withId = ({ seq, action }: { seq: number; action: NewAction }): Action => ({ ...action, id: seq })
const waiting = () => db.waiting.all().map(withId)

/** The waiting actions of `kind`, which the windows' data shows as already done. */
export const waitingOf = (kind: string) => waiting().filter((a) => a.kind === kind)

/** Queues `action` on its line, after what already waits there, and starts the line; one held back by `after` (a timestamp) holds back the line until then. */
export function wait(action: NewAction) {
  db.add(action)
  lines.soon(action.line)
}

/** Cancels waiting actions matching `which`, except one already running. Returns the cancelled ones. */
export function callOff(which: (action: Action) => boolean) {
  const off = waiting().filter((a) => which(a) && lines.doing(a.line) !== a.id)
  for (const { id } of off) db.waiting.drop(id)
  return off
}

/** Replaces every waiting action with what `change` returns; a running one re-reads it when it next may run. */
export function rewrite(change: (action: Action) => Action) {
  for (const action of waiting()) {
    const { id, ...changed } = change(action)
    db.waiting.set(action.id, changed)
  }
}

export type Entry = { id: number; action: Action }

const entryOf = (row: { seq: number; action: NewAction }): Entry => ({ id: row.seq, action: withId(row) })

/** Drops what waits and has its doer put the copy back. */
async function unqueue({ id, action }: Entry, error: Error) {
  db.waiting.drop(id)
  await doers[action.kind].refused(action, error)
  told()
}

const lines = queue({
  name: 'people',
  next: (line: string) => {
    const first = db.waiting.first(line)
    return first ? entryOf(first) : null
  },
  heldUntil: ({ action }: Entry) => action.after,
  lines: db.waiting.lines,
  drop: db.waiting.drop,
  apply: ({ action }: Entry) => doers[action.kind].run(action),
  did({ action }: Entry, made: string | undefined) {
    if (action.made && made) ids.renamed(action.made, made)
    told()
  },
  refuse: unqueue,
  listed: () => db.waiting.all().map((row) => ({ line: row.line, entry: entryOf(row) })),
  async callOff(entry: Entry) {
    quiet = true
    try {
      await unqueue(entry, new Error(t(CALLED_OFF)))
    } finally {
      quiet = false
    }
  },
  // Names the place that couldn't be reached on lines spanning many places, such as a block in every account.
  owner: (line: string, entry: Entry | undefined, error: (Error & { place?: string }) | undefined) => error?.place ?? (entry && doers[entry.action.kind].where(entry.action)),
  accountOf: (line: string, entry: Entry | undefined, error: (Error & { account?: string }) | undefined) => error?.account,
  notice: say,
  words: { down: phrase('{place} can’t be reached. Dispatch makes your change once it can.'), back: phrase('{place} is back. What you changed meanwhile is done.') },
})

/** Runs what was still waiting when Dispatch last quit or couldn't be reached. */
export const resume = lines.resume

/** For tests: resolves once everything that is waiting and can run has run. */
export const settled = lines.settled

/** For tests: clears stand-ins and the down lines, and closes contacts.db, as each test begins with a data folder of its own. */
export function reset() {
  ids.forget()
  lines.reset()
  db.close()
}
