/*
 * The queue behind every change made copy first (see COPY-FIRST.md): what the user did, in the copy already, waits on a
 * line (an account's mail, a calendar, an account's tasks, a person's blocks) to be done at its server, in order, at once
 * behind the answer. A server that can't be reached stops its line until it can, which is said once, and once it is back;
 * one that can't do it just now (reach.passing) is asked again a little later, a few times before it counts as a refusal;
 * what it refuses is dropped, put back by its area, and told of. Each line is tried again a little later, as well as when
 * its area asks. Each area keeps what waits where its copy is, and says how it is done: mail/outbox.js,
 * calendar/writing.js, tasks/waiting.js and contacts/writing.js.
 */
import { randomUUID } from 'node:crypto'
import * as log from './log.ts'
import { passing, unreachable } from './reach.ts'
import { t } from './words.ts'

/** How many times in all a server that could not do an action just now is asked before it counts as a refusal. */
export const TRIES = 10
/** How long a line that stopped waits before it is tried again. */
export const RETRY = 30_000

/**
 * Why a run stopped short: its server could not be reached, or could not do it just now.
 */
export type Stop = { why: 'down' | 'passing'; error: Error }

export type Reach = { isDown(line: string): boolean; wentDown(line: string): unknown; cameBack(line: string): unknown }
/** What waits on a line: an ID, and the action to do at the server. */
export type Entry = { id: unknown; action: { kind?: unknown } }

/** What a run did: what was done, with what `apply` resolved to, what was refused, and why it stopped, if it did. */
export type Ran<E extends Entry> = { done: (E & { result: unknown })[]; refused: (E & { error: Error })[]; stopped: Stop | null }

export type Area<E extends Entry, R> = {
  name: string
  next(line: string): E | null | undefined
  lines(): string[]
  drop(id: E['id']): unknown
  apply(entry: E, run: R | undefined): unknown
  did?(entry: E, result: unknown): void
  refuse(entry: E, error: Error, run: R | undefined): unknown
  begin?(line: string): R | Promise<R>
  end?(line: string, ended: Ran<E> & { wasDown: boolean; run: R | undefined }): unknown
  owner?(line: string, entry?: E | null, error?: unknown): string | null | undefined
  describe?(action: E['action']): string
  notice?(text: string, alert?: boolean): void
  words?: { down?: string; back?: string; refused?: string; backRefused?: string }
  reach?: Reach
  retry?: number
}

/**
 * A queue for an area, given:
 * - `name`, for the log;
 * - `next(line)`, the first of what waits on a line, { id, action, … }, read anew each time; `lines()`, the lines something
 *   waits on; `drop(id)`, which takes one out of what waits;
 * - `apply(entry, run)`, which does it at the server and resolves to what the area wants of it at the end; `did(entry,
 *   result)`, at once once it is done and dropped; `refuse(entry, error, run)`, once the server refused it and it is dropped, to
 *   put the copy back and drop what can't be done without it;
 * - `begin(line)`, before the first of a run, resolving to what the run shares (`run`), and `end(line, { done, refused,
 *   stopped, wasDown, run })` after its last; `begin` may throw as `apply` does;
 * - `owner(line, entry, error)`, whom a notice names, or null to say nothing; `describe(action)`, what a notice says it
 *   was; `notice(text, alert)`; `words`, { down, back, refused, backRefused }, phrases of {owner}, {account} or {place}
 *   (and {refused}, what was refused), each said where given (`backRefused` for refusals once a line is back);
 * - `reach`, { isDown, wentDown, cameBack } of a line, for an area that keeps which of its lines are down itself.
 * Returns { start, soon, unreached, held, doing, running, isDown, settled, resume, reset }.
 */
export function queue<E extends Entry, R>(area: Area<E, R>) {
  const { name, next, lines, drop, apply, did = () => {}, refuse, begin, end, owner = () => null, describe = () => '', notice = () => {}, words = {} } = area
  const running: Map<string, Promise<Ran<E>>> = new Map() // line → the promise of its run
  const stopped: Set<string> = new Set() // lines whose last run stopped short, until their next
  const doing: Map<string, E['id']> = new Map() // line → the ID of what is being done on it
  const tried: Map<E['id'], number> = new Map() // entry ID → how many times the server could not do it just now
  const timers: Map<string, NodeJS.Timeout> = new Map() // line → the timer to try it again
  const named: Map<string, string | null | undefined> = new Map() // line → whom it named as it went down, to name once it is back
  const downs: Set<string> = new Set()
  const reach: Reach = area.reach ?? { isDown: (line) => downs.has(line), wentDown: (line) => downs.add(line), cameBack: (line) => downs.delete(line) }
  // The areas' phrases name the owner as is natural to them: an account, a place, an owner.
  const say: (text: string | undefined, owner: string | null | undefined, refused?: string, alert?: boolean) => unknown = (text, owner, refused, alert): unknown => text && owner && notice(t(text, { owner, account: owner, place: owner, refused }), alert)

  /**
   * Does what waits on `line`, in order; resolves to { done, refused, stopped } once it has, or stopped.
   */
  function start(line: string): Promise<Ran<E>> {
    // Asked while a run goes, the run answers, even one that stops: the line then waits for its next try.
    const going = running.get(line)
    if (going) return going
    const run = work(line).finally(() => {
      running.delete(line)
      // What came as the run ended is done now, unless the line stopped.
      if (!stopped.has(line) && next(line)) start(line)
    })
    running.set(line, run)
    // Those who don't wait for it hear of what went wrong by its notices and the log.
    run.catch((error) => log.warn(`${name}: could not do what waited`, { line, error }))
    return run
  }

  /** Does what waits on `line` behind the answer, unless its server can't be reached, as then it waits for the next try. */
  const soon = (line: string) => void (reach.isDown(line) ? later(line) : start(line))

  async function work(line: string): Promise<Ran<E>> {
    stopped.delete(line)
    const wasDown = reach.isDown(line)
    const done: Ran<E>['done'] = []
    const refused: Ran<E>['refused'] = []
    let stop: Stop | null = null
    let run: R | undefined
    try {
      // Awaited only when it is a promise, so a run starts its first at once, as it is asked to.
      run = begin?.(line) as R | undefined
      if (run instanceof Promise) run = await run
    } catch (error) {
      if (unreachable(error)) stop = unreached(line, null, error)
      else if (passing(error)) {
        log.warn(`${name}: the server could not begin just now`, { line, error })
        stop = { why: 'passing', error: (error as Error) }
        later(line)
      } else throw (stopped.add(line), error)
    }
    try {
      for (let entry; !stop && (entry = next(line)); ) {
        doing.set(line, entry.id)
        try {
          const result = await apply(entry, run)
          tried.delete(entry.id)
          drop(entry.id)
          done.push({ ...entry, result })
          did(entry, result)
        } catch (error) {
          if (unreachable(error)) {
            stop = unreached(line, entry, error)
            break
          }
          const times = (tried.get(entry.id) ?? 0) + 1
          if (passing(error) && times < TRIES) {
            log.warn(`${name}: the server could not do it just now`, { line, kind: entry.action.kind, tried: times, error })
            tried.set(entry.id, times)
            stop = { why: 'passing', error: (error as Error) }
            later(line)
            break
          }
          tried.delete(entry.id)
          log.warn(`${name}: the server refused`, { line, kind: entry.action.kind, error })
          drop(entry.id)
          refused.push({ ...entry, error: (error as Error) })
          await refuse(entry, (error as Error), run)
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
      const said = refused.map((r) => `${describe(r.action)} (${r.error.message})`).join('; ')
      say(wasDown && words.backRefused ? words.backRefused : words.refused, who, said, true)
    } else if (wasDown && !stop && done.length) say(words.back, who)
    if (!stop && wasDown) {
      reach.cameBack(line)
      named.delete(line)
    }
    log.info(`${name}: done what waited`, { line, done: done.length, refused: refused.length, stopped: stop?.why ?? null })
    return { done, refused, stopped: stop }
  }

  /**
   * A line whose server can't be reached: said once, as it is found so, and it is tried again a little later. Returns why
   * its run stops.
   */
  function unreached(line: string, entry: E | null, error: unknown): Stop {
    if (!reach.isDown(line)) {
      const who = owner(line, entry, error)
      say(words.down, who)
      named.set(line, who)
    }
    reach.wentDown(line)
    later(line)
    return { why: 'down', error: (error as Error) }
  }

  /**
   * Tries a line again a little later.
   */
  function later(line: string) {
    if (timers.has(line)) return
    const timer = setTimeout(() => {
      timers.delete(line)
      if (next(line)) start(line)
    }, area.retry ?? RETRY)
    timer.unref?.()
    timers.set(line, timer)
  }

  return {
    start,
    soon,
    unreached,
    /** Whether a line's copy is the queue's: something waits on it, or is being done. */
    held: (line: string) => running.has(line) || Boolean(next(line)),
    /** The ID of what is being done on a line just now, if anything is. */
    doing: (line: string) => doing.get(line) ?? null,
    /** The run doing what waits on a line, if one is. */
    running: (line: string) => running.get(line) ?? null,
    isDown: (line: string) => reach.isDown(line),
    /** Resolves once what waits, and can be done, is done. */
    async settled() {
      while (running.size) await Promise.all([...running.values()].map((run) => run.catch(() => {})))
    },
    /** Does what waits on every line, as at the start, unless it is being done already. */
    resume: () => {
      for (const line of new Set(lines())) start(line)
    },
    /** For tests: forgets which lines were down, how often each was tried, and the timers. */
    reset() {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      tried.clear()
      named.clear()
      downs.clear()
      stopped.clear()
    },
  }
}

const STAND_IN = 'waiting:'
/** An ID for what is made at the server, which stands in for the one it gives until it does. */
export const standIn = () => `${STAND_IN}${randomUUID()}`
/** Whether an ID is a stand-in's. */
export const standsIn = (id: string | null | undefined) => String(id ?? '').startsWith(STAND_IN)

/**
 * The IDs stand-ins had and those of what was made in their place, for what still asks by the old one: `current(id)`,
 * the made one's for a stand-in's; `renamed(from, to)`; `forget()`.
 */
export function standIns() {
  const ids: Map<string, string> = new Map()
  return {
    current: (id: string) => ids.get(id) ?? id,
    renamed: (from: string, to: string) => void ids.set(from, to),
    forget: () => ids.clear(),
  }
}
