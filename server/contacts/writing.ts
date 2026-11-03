/*
 * Queued writes to people (see COPY-FIRST.md): blocking and unblocking, Save to contacts and contact groups. The windows
 * show the change immediately, from settings (who is blocked) or from queued actions laid over the address books
 * (`waitingOf`). The provider write waits in settings' `peopleWaiting` and runs right after the answer, in order on each
 * line: an address's blocks, or an account's or address book's contacts. Each kind's work is registered by its own module
 * with `doer`: block.ts, save-contact.ts, groups.ts.
 */
import { randomUUID } from 'node:crypto'
import { settings, updateSettings } from '../settings.ts'
import { isDown } from '../reach.ts'
import { queue, standIn, standIns, standsIn } from '../queue.ts'
import * as scheduler from '../scheduler.ts'
import { phrase } from '../words.ts'
import type { Broadcast } from '../events.js'

// Window notifications and notices, supplied by the server's index (see onWrite).
let hooks: { changed: Broadcast; notice: Function } = { changed: () => {}, notice: () => {} }

/** Sets how windows are told of changes (`changed`, a { type: 'people' } event) and shown notices (`notice(text, alert)`). */
export const onWrite = (given: Partial<typeof hooks>) => (hooks = { ...hooks, ...given })

/** Tells every window that people data changed. */
export const told = () => hooks.changed({ type: 'people' })

/** Shows `text` in every window; `alert` when the failure loses something. */
export const say = (text: string, alert = false) => hooks.notice(text, alert)

/** A write waiting for the provider; its `kind`'s doer reads the other fields, which `wait` stored. */
export type NewAction = { kind: string; line: string; made?: string | null; [field: string]: any }

export type Action = NewAction & { id: string }
export type Doer<A> = { run: (action: A) => Promise<unknown>; refused: (action: A, error: Error) => unknown; where: (action: A) => string | null | undefined }

// `run` resolves to the id of what it created, for actions with a stand-in (`made`); `where` names the place in notices.
const doers: Record<string, Doer<any>> = {}

/** Registers how actions of `kind` are done at the provider and what happens when one is refused. */
export const doer = <A>(kind: string, work: Doer<A>) => void (doers[kind] = work)

export { standIn, standsIn }

const ids = standIns()
/** The real id for `id`: the created one's when `id` was a stand-in that has since been made. */
export const current = ids.current

const waiting = (): Action[] => settings().peopleWaiting ?? []
const keep = (list: Action[]) => updateSettings({ peopleWaiting: list })

/** The waiting actions of `kind`, which the windows' data shows as already done. */
export const waitingOf = (kind: string) => waiting().filter((a) => a.kind === kind)

/** Queues `action` on its line, after what already waits there, and starts the line. */
export function wait(action: NewAction) {
  const id = randomUUID()
  keep([...waiting(), { id, ...action }])
  lines.soon(action.line)
  startOnceDue(action)
  return id
}

/** Starts the line once an action held back by `after` (a timestamp) is due; actions behind it keep waiting. */
function startOnceDue({ after, line }: NewAction) {
  if (after > Date.now()) scheduler.after(after - Date.now() + 20, () => lines.soon(line))
}

/** Cancels waiting actions matching `which`, except one already running. Returns the cancelled ones. */
export function callOff(which: (action: Action) => boolean) {
  const off = waiting().filter((a) => which(a) && lines.doing(a.line) !== a.id)
  if (off.length) keep(waiting().filter((a) => !off.some((o) => o.id === a.id)))
  return off
}

/** Replaces every waiting action with what `change` returns; a running one re-reads it when it next may run. */
export const rewrite = (change: (action: Action) => Action) => keep(waiting().map(change))

export type Entry = { id: string; action: Action }

const lines = queue({
  name: 'people',
  next: (line: string) => {
    const action = waiting().find((a) => a.line === line)
    return action && !(action.after > Date.now()) ? { id: action.id, action } : null
  },
  lines: () => waiting().map((a) => a.line),
  drop: (id: string) => keep(waiting().filter((a) => a.id !== id)),
  apply: ({ action }: Entry) => doers[action.kind].run(action),
  did({ action }: Entry, made: string | undefined) {
    if (action.made && made) ids.renamed(action.made, made)
    told()
  },
  async refuse({ action }: Entry, error: Error) {
    await doers[action.kind].refused(action, error)
    told()
  },
  // Names the place that couldn't be reached on lines spanning many places, such as a block in every account. A mail
  // account known to be offline already announces that, and when it is back, like the outbox does, so this stays silent.
  owner: (line: string, entry: Entry | undefined, error: (Error & { account?: string; place?: string }) | undefined) => (error?.account && isDown(error.account) ? null : (error?.place ?? (entry && doers[entry.action.kind].where(entry.action)))),
  notice: say,
  words: { down: phrase('{place} can’t be reached. Dispatch makes your change once it can.'), back: phrase('{place} is back. What you changed meanwhile is done.') },
})

/** Runs what was still waiting when Dispatch last quit or couldn't be reached. */
export function resume() {
  lines.resume()
  for (const action of waiting()) startOnceDue(action)
}

/** For tests: resolves once everything that is waiting and can run has run. */
export const settled = lines.settled

/** For tests: clears stand-ins and the down lines. */
export function reset() {
  ids.forget()
  lines.reset()
}
