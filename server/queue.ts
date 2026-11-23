/*
 * The queue behind every copy-first change (see COPY-FIRST.md): the user's action is already applied to the copy and waits
 * on a line (an account's mail, a calendar, an account's tasks, a person's blocks) to be applied at its server, in order,
 * right after the response. An unreachable server stops its line until it is back; going down and coming back are each
 * announced once. A server that can't do an action just now (reach.passing) is retried a few times before it counts as
 * a refusal. Refused actions are dropped, restored in the copy by their area, and reported. Each line is also retried
 * periodically and whenever its area asks. Each area stores its pending actions beside its copy and defines how to apply
 * them: mail/outbox.js, calendar/writing.js, tasks/waiting.js and contacts/writing.js.
 */
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import * as log from './log.ts'
import { isDown as accountDown, passing, sleptSince, unreachable } from './net/reach.ts'
import * as scheduler from './scheduler.ts'
import { t } from './text/words.ts'
import { phrase } from './text/i18n.ts'

/** Attempts in total before an action the server keeps failing "just now" counts as refused. */
export const TRIES = 10
/** Milliseconds a stopped line waits before it is retried. */
const RETRY = 30_000

/** What waits in an area's queue, as the outbox lists it: `id` names the area and the entry. */
export type Listed = { id: string; line: string; accountId?: string; place: string; what: string }

const every: Set<{ resume(): void; listed(): Listed[]; callOff(id: string): Promise<boolean> }> = new Set()

/** Starts what waits in every area's queue at once, as when an account comes back or the user asks to try again. */
export const resumeEvery = () => every.forEach((made) => made.resume())

/** What waits in every area whose changes may be called off, oldest first in each. */
export const waitingEverywhere = () => [...every].flatMap((made) => made.listed())

const listeners: Set<() => void> = new Set()
/** Calls `listener` whenever what `waitingEverywhere` lists may have changed. */
export const onWaiting = (listener: () => void) => void listeners.add(listener)
const waitingChanged = () => listeners.forEach((listener) => listener())

/** Calls off what `waitingEverywhere` listed as `id`; false when it is no longer waiting. */
export async function callOffAnywhere(id: string) {
  for (const made of every) if (await made.callOff(id)) return true
  return false
}

/** How long a server that couldn't do it just now asked to be left alone; undefined when it didn't say. */
const askedWait = (error: unknown) => (error as { wait?: number }).wait || undefined

/** Why a run stopped early: the server was unreachable, or couldn't do the action just now. */
export type Stop = { why: 'down' | 'passing'; error: Error }

export type Reach = { isDown(line: string): boolean; wentDown(line: string): unknown; cameBack(line: string): unknown }
/** A pending item on a line: an ID and the action to apply at the server. */
export type Entry = { id: unknown; action: { kind?: unknown } }

/** The outcome of a run: entries done (with what `apply` resolved to), entries refused, and why it stopped, if it did. */
export type Ran<E extends Entry> = { done: (E & { result: unknown })[]; refused: (E & { error: Error })[]; stopped: Stop | null }

export type Area<E extends Entry, R> = {
  name: string
  next(line: string): E | null | undefined
  heldUntil?(entry: E): number | null | undefined
  lines(): string[]
  drop(id: E['id']): unknown
  apply(entry: E, run: R | undefined): unknown
  did?(entry: E, result: unknown): void
  refuse(entry: E, error: Error, run: R | undefined): unknown
  begin?(line: string): R | Promise<R>
  end?(line: string, ended: Ran<E> & { wasDown: boolean; run: R | undefined }): unknown
  owner?(line: string, entry?: E | null, error?: unknown): string | null | undefined
  accountOf?(line: string, entry?: E | null, error?: unknown): string | null | undefined
  listed?(): { line: string; entry: E }[]
  callOff?(entry: E): unknown
  describe?(action: E['action']): string
  notice?(text: string, alert?: boolean): void
  words?: { down?: string; back?: string; refused?: string; backRefused?: string }
  reach?: Reach
  retry?: number
}

/**
 * Creates a queue for an area. The area provides:
 * - `name`, for the log;
 * - `next(line)`: the first pending entry { id, action, … } on a line, read anew each time; `lines()`: the lines with
 *   pending entries; `drop(id)`: removes an entry; `heldUntil(entry)`: a time before which it, and the line behind it,
 *   waits, as for Undo;
 * - `apply(entry, run)`: applies it at the server and resolves to whatever the area needs afterwards; `did(entry,
 *   result)`: called right after it is done and dropped; `refuse(entry, error, run)`: called when the server refused it,
 *   to drop it in the same transaction as it restores the copy, and drop dependent entries (an entry it leaves is
 *   dropped after it);
 * - `begin(line)`: before a run's first entry, resolves to state shared by the run (`run`); `end(line, { done, refused,
 *   stopped, wasDown, run })`: after its last; `begin` may throw like `apply`;
 * - `owner(line, entry, error)`: who a notice names, or null for no notice; `accountOf(line, entry, error)`: the account
 *   whose server a line waits for, of which nothing is said while mail already says it can't be reached;
 *   `listed()`: everything waiting, each with its line, and `callOff(entry)`: drops it and puts its copy back without a
 *   notice, for the user to call off what waits; `describe(action)`: how a notice describes
 *   the action; `notice(text, alert)`: shows it; `words`, { down, back, refused, backRefused }: phrases that may use
 *   {owner}, {account}, {place} and {refused}; `backRefused` replaces `refused` for refusals after a line comes back;
 * - `reach`, { isDown, wentDown, cameBack }: for an area that tracks its own down lines.
 * Returns { start, soon, unreached, held, doing, running, isDown, settled, resume, reset }.
 */
export function queue<E extends Entry, R>(area: Area<E, R>) {
  const { name, next, lines, drop, apply, did = () => {}, refuse, begin, end, owner = () => null, describe = () => '', notice = () => {}, words = {} } = area
  const running: Map<string, Promise<Ran<E>>> = new Map() // line → its current run
  const stopped: Set<string> = new Set() // lines whose last run stopped early, until the next run
  const doing: Map<string, E['id']> = new Map() // line → ID of the entry being applied
  const tried: Map<E['id'], number> = new Map() // entry ID → times the server couldn't do it just now
  const retries: Map<string, { retry: scheduler.Loop; at: number }> = new Map() // line → its pending retry, due at `at`
  const named: Map<string, string | null | undefined> = new Map() // line → owner named when it went down, reused when it is back
  const downs: Set<string> = new Set()
  const reach: Reach = area.reach ?? { isDown: (line) => downs.has(line), wentDown: (line) => downs.add(line), cameBack: (line) => downs.delete(line) }
  // The owner fills {owner}, {account} and {place} alike, so each area's phrases can use the word that suits it.
  const say: (text: string | undefined, owner: string | null | undefined, refused?: string, alert?: boolean) => unknown = (text, owner, refused, alert): unknown => text && owner && notice(t(text, { owner, account: owner, place: owner, refused }), alert)

  /** Applies the pending entries on `line` in order; resolves to { done, refused, stopped } when finished or stopped. */
  function start(line: string): Promise<Ran<E>> {
    // While a run is going, callers share it, even if it stops; the line then waits for its next retry.
    const going = running.get(line)
    if (going) return going
    const run = work(line).finally(() => {
      running.delete(line)
      // Entries added while the run ended are processed now, unless the line stopped.
      if (!stopped.has(line) && ready(line)) start(line)
    })
    running.set(line, run)
    // Callers that don't await the run learn of failures from its notices and the log.
    run.catch((error) => log.warn(`${name}: could not do what waited`, { line, error }))
    return run
  }

  /** The line's first entry if it may go now; one held back starts the line again once it may. */
  function ready(line: string) {
    const entry = next(line)
    const until = entry && area.heldUntil?.(entry)
    if (!until || until <= Date.now()) return entry
    later(line, until - Date.now())
    return null
  }

  /** Starts `line` in the background, or leaves it for the next retry when its server is unreachable. */
  const soon = (line: string) => void (waitingChanged(), reach.isDown(line) ? later(line) : start(line))

  async function work(line: string): Promise<Ran<E>> {
    stopped.delete(line)
    const wasDown = reach.isDown(line)
    const done: Ran<E>['done'] = []
    const refused: Ran<E>['refused'] = []
    let stop: Stop | null = null
    let run: R | undefined
    let from = Date.now()
    try {
      // Awaits only a promise, so a synchronous `begin` doesn't delay the first entry.
      run = begin?.(line) as R | undefined
      if (run instanceof Promise) run = await run
    } catch (error) {
      if (unreachable(error)) stop = unreached(line, null, error, from)
      else if (passing(error)) {
        log.warn(`${name}: the server could not begin just now`, { line, error })
        stop = { why: 'passing', error: (error as Error) }
        later(line, askedWait(error))
      } else throw (stopped.add(line), error)
    }
    try {
      for (let entry; !stop && (entry = ready(line)); ) {
        doing.set(line, entry.id)
        from = Date.now()
        try {
          const result = await apply(entry, run)
          tried.delete(entry.id)
          drop(entry.id)
          done.push({ ...entry, result })
          did(entry, result)
        } catch (error) {
          if (unreachable(error)) {
            stop = unreached(line, entry, error, from)
            break
          }
          const times = (tried.get(entry.id) ?? 0) + 1
          if (passing(error) && times < TRIES) {
            log.warn(`${name}: the server could not do it just now`, { line, kind: entry.action.kind, tried: times, error })
            tried.set(entry.id, times)
            stop = { why: 'passing', error: (error as Error) }
            later(line, askedWait(error))
            break
          }
          tried.delete(entry.id)
          log.warn(`${name}: the server refused`, { line, kind: entry.action.kind, error })
          refused.push({ ...entry, error: (error as Error) })
          try {
            await refuse(entry, (error as Error), run)
          } finally {
            if (next(line)?.id === entry.id) drop(entry.id)
          }
        } finally {
          doing.delete(line)
        }
      }
    } finally {
      if (stop) stopped.add(line)
      await end?.(line, { done, refused, stopped: stop, wasDown, run })
    }
    const who = named.has(line) ? named.get(line) : owner(line)
    if (refused.length && words.refused) {
      const said = refused.map((entry) => `${describe(entry.action)} (${entry.error.message})`).join('; ')
      say(wasDown && words.backRefused ? words.backRefused : words.refused, who, said, true)
    } else if (wasDown && !stop && done.length) say(words.back, who)
    if (!stop && wasDown) {
      reach.cameBack(line)
      named.delete(line)
    }
    log.info(`${name}: done what waited`, { line, done: done.length, refused: refused.length, stopped: stop?.why ?? null })
    waitingChanged()
    return { done, refused, stopped: stop }
  }

  /** Handles a line whose server is unreachable: announces it once, schedules a retry, and returns the Stop for its run. */
  function unreached(line: string, entry: E | null, error: unknown, from = Date.now()): Stop {
    // A Mac that slept through the attempt missed nothing of the server's; the line just goes again.
    if (sleptSince(from)) {
      later(line)
      return { why: 'passing', error: (error as Error) }
    }
    if (!reach.isDown(line)) {
      const told = accountDown(area.accountOf?.(line, entry, error) ?? '')
      const who = told ? null : owner(line, entry, error)
      say(words.down, who)
      named.set(line, who)
    }
    reach.wentDown(line)
    later(line)
    return { why: 'down', error: (error as Error) }
  }

  /** Tries `line` again in `wait` milliseconds, unless it is to be tried sooner already. */
  function later(line: string, wait = area.retry ?? RETRY) {
    const at = Date.now() + wait
    const set = retries.get(line)
    if (set?.retry.running && set.at <= at) return
    set?.retry.stop()
    const retry = scheduler.after(wait, () => {
      retries.delete(line)
      if (next(line)) start(line)
    })
    retries.set(line, { retry, at })
  }

  const resume = () => {
    for (const line of new Set(lines())) start(line)
  }
  const listed = () => (area.callOff ? (area.listed?.() ?? []) : [])
  every.add({
    resume,
    listed: () =>
      listed().map(({ line, entry }) => {
        const accountId = area.accountOf?.(line, entry)
        return { id: `${name}:${entry.id}`, line, ...(accountId && { accountId }), place: owner(line, entry) ?? '', what: describe(entry.action) }
      }),
    async callOff(id) {
      const found = listed().find(({ line, entry }) => `${name}:${entry.id}` === id && doing.get(line) !== entry.id)
      if (!found) return false
      await area.callOff?.(found.entry)
      if (listed().some(({ entry }) => entry.id === found.entry.id)) drop(found.entry.id)
      waitingChanged()
      return true
    },
  })

  return {
    start,
    soon,
    unreached,
    /** Whether the queue owns a line's copy: an entry is pending or being applied. */
    held: (line: string) => running.has(line) || Boolean(next(line)),
    /** The ID of the entry being applied on a line, if any. */
    doing: (line: string) => doing.get(line) ?? null,
    /** The line's current run, if any. */
    running: (line: string) => running.get(line) ?? null,
    isDown: (line: string) => reach.isDown(line),
    /** Resolves when everything that can be applied has been. */
    async settled() {
      while (running.size) await Promise.all([...running.values()].map((run) => run.catch(() => {})))
    },
    /** Starts every line with pending entries (as at startup), skipping lines already running. */
    resume,
    /** For tests: clears down lines, retry counts and retries. */
    reset() {
      for (const { retry } of retries.values()) retry.stop()
      retries.clear()
      tried.clear()
      named.clear()
      downs.clear()
      stopped.clear()
    },
  }
}

/** What a notice calls what waited, by its kind, of the thing `{title}` names. */
export const SAID = { create: phrase('Make “{title}”'), update: phrase('Change “{title}”'), remove: phrase('Delete “{title}”') }
/** What a notice says of what a server refused. */
export const REFUSED = phrase('{account} would not do this: {refused}.')
/** Why what waited didn't happen once the user called it off, for whoever awaited it. */
export const CALLED_OFF = phrase('Called off')

/**
 * The table of what waits in an area's store, `waiting`, by `seq`, the column of the `line` it waits on, and its `action`
 * as JSON: `all()`, everything that waits, in order; `of(line)`, what waits on a line in order, and its `first`;
 * `has(line)`; `lines()`, those something waits on, by what waited longest; `add(line, action)`, which gives its seq;
 * `set(seq, action)`, `drop(seq)` and `forget(line)`, which drops all a line waits for.
 */
export function waitingTable<A, Row extends { seq: number; action: string }>(data: () => DatabaseSync, line: string) {
  const parsed = (row: Row) => ({ ...row, action: JSON.parse(row.action) as A })
  return {
    all: () => (data().prepare('SELECT * FROM waiting ORDER BY seq').all() as Row[]).map(parsed),
    of: (value: string) => (data().prepare(`SELECT * FROM waiting WHERE ${line} = ? ORDER BY seq`).all(value) as Row[]).map(parsed),
    first(value: string) {
      const row = data().prepare(`SELECT * FROM waiting WHERE ${line} = ? ORDER BY seq LIMIT 1`).get(value) as Row | undefined
      return row && parsed(row)
    },
    has: (value: string) => Boolean(data().prepare(`SELECT 1 FROM waiting WHERE ${line} = ?`).get(value)),
    lines: () => (data().prepare(`SELECT ${line} AS line FROM waiting GROUP BY ${line} ORDER BY min(seq)`).all() as { line: string }[]).map((w) => w.line),
    add: (value: string, action: A) => Number(data().prepare(`INSERT INTO waiting (${line}, action) VALUES (?, ?)`).run(value, JSON.stringify(action)).lastInsertRowid),
    set: (seq: number, action: A) => data().prepare('UPDATE waiting SET action = ? WHERE seq = ?').run(JSON.stringify(action), seq),
    drop: (seq: number) => data().prepare('DELETE FROM waiting WHERE seq = ?').run(seq),
    forget: (value: string) => data().prepare(`DELETE FROM waiting WHERE ${line} = ?`).run(value),
  }
}

const STAND_IN = 'waiting:'
/** A temporary ID for something being created at the server, used until the server assigns the real one. */
export const standIn = () => `${STAND_IN}${randomUUID()}`
/** Whether an ID is a temporary stand-in. */
export const standsIn = (id: string | null | undefined) => String(id ?? '').startsWith(STAND_IN)

/** Maps stand-in IDs to the real IDs once assigned, for callers still using the old one: `current(id)` returns the real ID, `renamed(from, to)` records it, `forget()` clears. */
export function standIns() {
  const ids: Map<string, string> = new Map()
  return {
    current: (id: string) => ids.get(id) ?? id,
    renamed: (from: string, to: string) => void ids.set(from, to),
    forget: () => ids.clear(),
  }
}
