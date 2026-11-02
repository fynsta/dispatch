/*
 * What is done to people (see COPY-FIRST.md): blocking and unblocking, Save to contacts and contact groups. What the windows
 * show changes at once, as who is blocked in settings, or as what waits laid over the address books (`waitingOf`), and
 * what is to be done at the provider waits in settings' `peopleWaiting`, done at once behind the answer, in order on each
 * line: an address's blocks, an account's or an address book's contacts. Each kind's work is registered by the module that
 * knows it (`doer`): block.ts, save-contact.js, groups.js.
 */
import { randomUUID } from 'node:crypto'
import { settings, updateSettings } from '../settings.ts'
import { isDown } from '../reach.ts'
import { queue, standIn, standIns, standsIn } from '../queue.ts'
import { phrase } from '../words.ts'

// What the windows are told, and the notices: index.js's (see onWrite).
let hooks: { changed: import('../events.js').Broadcast; notice: Function } = { changed: () => {}, notice: () => {} }

/**
 * Has the windows told of a change (`changed(event)`, a { type: 'people' } event) and notices said (`notice(text, alert)`).
 */
export const onWrite = (given: Partial<typeof hooks>) => (hooks = { ...hooks, ...given })

/** Tells every window that what it shows of people changed. */
export const told = () => hooks.changed({ type: 'people' })

/** Says `text` in every window, as an alert where something is lost by it. */
export const say = (text: string, alert = false) => hooks.notice(text, alert)

/**
 * What waits to be done at the provider: its `kind`'s doer reads the rest, which it was given in `wait`.
 */
export type NewAction = { kind: string; line: string; made?: string | null; [field: string]: any }

export type Action = NewAction & { id: string }
export type Doer<A> = { run: (action: A) => Promise<unknown>; refused: (action: A, error: Error) => unknown; where: (action: A) => string | null | undefined }

// Each kind's work: { run(action), refused(action, error), where(action) }: `run` resolves to the ID of what it made, for an
// action with a stand-in (`made`); `where` names the line's place in a notice.
const doers: Record<string, Doer<any>> = {}

/**
 * Registers how actions of `kind` are done at the provider, and what is put back when one is refused.
 */
export const doer = <A>(kind: string, work: Doer<A>) => void (doers[kind] = work)

export { standIn, standsIn }

const ids = standIns()
/** What `id` is now: the made one's, for a stand-in whose thing has been made. */
export const current = ids.current

/**
 * What waits, in order.
 */
const waiting = (): Action[] => settings().peopleWaiting ?? []
const keep = (list: Action[]) => updateSettings({ peopleWaiting: list })

/** What waits of `kind`, for the windows' copy to show it as done. */
export const waitingOf = (kind: string) => waiting().filter((a) => a.kind === kind)

/**
 * Keeps `action` ({ kind, line, … }) to be done on its line, after what waits there already, and starts the line.
 */
export function wait(action: NewAction) {
  const id = randomUUID()
  keep([...waiting(), { id, ...action }])
  lines.soon(action.line)
  startOnceDue(action)
  return id
}

/** One held back (`after`, a time) starts its line once it may, and keeps what is behind it waiting meanwhile. */
function startOnceDue({ after, line }: NewAction) {
  if (after > Date.now()) setTimeout(() => lines.soon(line), after - Date.now() + 20).unref()
}

/**
 * Calls off what waits and matches `which`, but not what is being done; returns what was called off.
 */
export function callOff(which: (action: Action) => boolean) {
  const off = waiting().filter((a) => which(a) && lines.doing(a.line) !== a.id)
  if (off.length) keep(waiting().filter((a) => !off.some((o) => o.id === a.id)))
  return off
}

/**
 * Changes what still waits, as `change` gives each back (one being done too, which reads it again once it may).
 */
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
  // A line of many places, as a block in every account, names the one that couldn't be reached. A mail account known to
  // be offline says so by itself, and that it is back, as the outbox does: then this says nothing.
  owner: (line: string, entry: Entry | undefined, error: (Error & { account?: string; place?: string }) | undefined) => (error?.account && isDown(error.account) ? null : (error?.place ?? (entry && doers[entry.action.kind].where(entry.action)))),
  notice: say,
  words: { down: phrase('{place} can’t be reached. Dispatch makes your change once it can.'), back: phrase('{place} is back. What you changed meanwhile is done.') },
})

/** Does what waited when Dispatch last quit, or couldn't be reached. */
export function resume() {
  lines.resume()
  for (const action of waiting()) startOnceDue(action)
}

/** For tests: once what waits now and can be done is done. */
export const settled = lines.settled

/** For tests: forgets the stand-ins and the lines that were down. */
export function reset() {
  ids.forget()
  lines.reset()
}
