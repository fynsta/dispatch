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
import * as log from './log.js'
import { passing, unreachable } from './mail/reach.js'
import { t } from './words.js'

/** How many times in all a server that could not do an action just now is asked before it counts as a refusal. */
export const TRIES = 10
/** How long a line that stopped waits before it is tried again. */
export const RETRY = 30_000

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
export function queue(area) {
  const { name, next, lines, drop, apply, did = () => {}, refuse, begin, end, owner = () => null, describe = () => '', notice = () => {}, words = {} } = area
  const running = new Map() // line → the promise of its run
  const stopped = new Set() // lines whose last run stopped short, until their next
  const doing = new Map() // line → the ID of what is being done on it
  const tried = new Map() // entry ID → how many times the server could not do it just now
  const timers = new Map() // line → the timer to try it again
  const named = new Map() // line → whom it named as it went down, to name once it is back
  const downs = new Set()
  const reach = area.reach ?? { isDown: (line) => downs.has(line), wentDown: (line) => downs.add(line), cameBack: (line) => downs.delete(line) }
  // The areas' phrases name the owner as is natural to them: an account, a place, an owner.
  const say = (text, owner, refused, alert) => text && owner && notice(t(text, { owner, account: owner, place: owner, refused }), alert)

  /** Does what waits on `line`, in order; resolves to { done, refused, stopped } once it has, or stopped. */
  function start(line) {
    // Asked while a run goes, the run answers, even one that stops: the line then waits for its next try.
    if (running.has(line)) return running.get(line)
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
  const soon = (line) => void (reach.isDown(line) ? later(line) : start(line))

  async function work(line) {
    stopped.delete(line)
    const wasDown = reach.isDown(line)
    const done = []
    const refused = []
    let stop = null
    let run
    try {
      // Awaited only when it is a promise, so a run starts its first at once, as it is asked to.
      run = begin?.(line)
      if (run instanceof Promise) run = await run
    } catch (error) {
      if (unreachable(error)) stop = unreached(line, null, error)
      else if (passing(error)) {
        log.warn(`${name}: the server could not begin just now`, { line, error })
        stop = { why: 'passing', error }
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
            stop = { why: 'passing', error }
            later(line)
            break
          }
          tried.delete(entry.id)
          log.warn(`${name}: the server refused`, { line, kind: entry.action.kind, error })
          drop(entry.id)
          refused.push({ ...entry, error })
          await refuse(entry, error, run)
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
  function unreached(line, entry, error) {
    if (!reach.isDown(line)) {
      const who = owner(line, entry, error)
      say(words.down, who)
      named.set(line, who)
    }
    reach.wentDown(line)
    later(line)
    return { why: 'down', error }
  }

  /** Tries a line again a little later. */
  function later(line) {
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
    held: (line) => running.has(line) || Boolean(next(line)),
    /** The ID of what is being done on a line just now, if anything is. */
    doing: (line) => doing.get(line) ?? null,
    /** The run doing what waits on a line, if one is. */
    running: (line) => running.get(line) ?? null,
    isDown: (line) => reach.isDown(line),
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
export const standsIn = (id) => String(id ?? '').startsWith(STAND_IN)

/**
 * The IDs stand-ins had and those of what was made in their place, for what still asks by the old one: `current(id)`,
 * the made one's for a stand-in's; `renamed(from, to)`; `forget()`.
 */
export function standIns() {
  const ids = new Map()
  return { current: (id) => ids.get(id) ?? id, renamed: (from, to) => void ids.set(from, to), forget: () => ids.clear() }
}
