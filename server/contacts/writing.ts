import { randomUUID } from 'node:crypto'
import { CALLED_OFF, queue, standIns } from '../queue.ts'
import { t } from '../text/words.ts'
import { hookable } from '../hookable.ts'
import * as db from './db.ts'
import type { Broadcast } from '../events.ts'
import { SECOND_MS } from '../text/dates.ts'

export const UNDO_WINDOW = 10 * SECOND_MS

const written = hookable<{ changed: Broadcast; notice: (text: string, alert?: boolean) => void }>({ changed: () => {}, notice: () => {} })
const { hooks } = written
export const onWrite = written.onWrite

export const told = () => hooks.changed({ type: 'people' })

let quiet = false

export const say = (text: string, alert = false) => void (quiet || hooks.notice(text, alert))

export type NewAction = { kind: string; line: string; made?: string | null; [field: string]: any }

export type Action = NewAction & { id: number }
export type Doer<A> = { run: (action: A) => Promise<unknown>; refused: (action: A, error: Error) => unknown; where: (action: A) => string | null | undefined }

const doers: Record<string, Doer<any>> = {}

export const doer = <A>(kind: string, work: Doer<A>) => void (doers[kind] = work)

const ids = standIns()
export const current = ids.current

const withId = ({ seq, action }: { seq: number; action: NewAction }): Action => ({ ...action, id: seq })
const waiting = () => db.waiting.all().map(withId)

export const waitingOf = (kind: string) => waiting().filter((a) => a.kind === kind)

export function wait(action: NewAction) {
  db.add(action)
  lines.soon(action.line)
}

export function callOff(which: (action: Action) => boolean) {
  const off = waiting().filter((a) => which(a) && lines.doing(a.line) !== a.id)
  for (const { id } of off) db.waiting.drop(id)
  return off
}

export function waitTogether(actions: NewAction[]) {
  const together = randomUUID()
  for (const action of actions) wait({ ...action, together, parts: actions.length })
  return together
}

export function callOffTogether(together: string) {
  const parts = waiting().filter((a) => a.together === together)
  if (!parts.length || parts.length < parts[0].parts || parts.some((a) => lines.doing(a.line) === a.id)) return false
  callOff((a) => a.together === together)
  return true
}

export function rewrite(change: (action: Action) => Action) {
  for (const action of waiting()) {
    const { id, ...changed } = change(action)
    db.waiting.set(action.id, changed)
  }
}

export type Entry = { id: number; action: Action }

const entryOf = (row: { seq: number; action: NewAction }): Entry => ({ id: row.seq, action: withId(row) })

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
  owner: (line: string, entry: Entry | undefined, error: (Error & { place?: string }) | undefined) => error?.place ?? (entry && doers[entry.action.kind].where(entry.action)),
  accountOf: (line: string, entry: Entry | undefined, error: (Error & { account?: string }) | undefined) => error?.account,
  notice: say,
})

export const resume = lines.resume

export const settled = lines.settled

export function reset() {
  ids.forget()
  lines.reset()
  db.close()
}
