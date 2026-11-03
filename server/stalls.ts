import { AsyncLocalStorage } from 'node:async_hooks'
import { performance } from 'node:perf_hooks'
import * as log from './log.ts'
import * as scheduler from './scheduler.ts'
import type { ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { Loop } from './scheduler.ts'

/*
 * Detects what blocks Dispatch. The server runs in the app's main process, so work that keeps it busy for seconds
 * freezes the whole app. Two log lines report it:
 *   WARN  stall: a database call held up Dispatch ms=4210 during="GET /api/meeting" sql="SELECT o.* FROM occurrences …"
 *   WARN  stall: Dispatch was held up seconds=4.3 during="GET /api/meeting, sync"
 * `during` names the request or job the call was made for, and those under way during the stall (marked by `requests` and
 * `during`). The SQL is the bare statement with bound values kept apart, so it contains no mail content.
 */

export const limits = { call: 1000, held: 3000, every: 500 } // milliseconds; tests shorten them

export type Entry = { name: () => string; from: number }

const marked: AsyncLocalStorage<Entry> = new AsyncLocalStorage()
const underway: Set<Entry> = new Set()
let ended: Entry[] = [] // entries that ended since the last check; they may have caused the stall

function mark(name: () => string) {
  const entry = { name, from: performance.now() }
  underway.add(entry)
  const end = () => underway.delete(entry) && ended.push(entry)
  return { entry, end }
}

const named = (entries: Entry[]) => [...new Set(entries.map((entry) => entry.name()))].join(', ') || 'nothing marked'

/** Runs `fn` as the job `label` (e.g. 'calendars'), until it settles; stalls during it are logged with that label. */
export function during<T>(label: string, fn: () => T): T {
  const { entry, end } = mark(() => label)
  let result: T
  try {
    result = marked.run(entry, fn)
  } catch (error) {
    end()
    throw error
  }
  Promise.resolve(result).then(end, end)
  return result
}

/** Express middleware: marks each request by method and route (e.g. `GET /api/meeting`) until it is answered. The window's event stream stays open for the window's lifetime and isn't counted. */
export function requests(req: { method: string; path: string; baseUrl: string; route?: { path: string } }, res: ServerResponse, next: () => void) {
  if (req.path === '/api/events') return next()
  // Uses the route pattern, not the path, which may contain a folder or address; it is known only after routing.
  const { entry, end } = mark(() => `${req.method} ${req.route ? req.baseUrl + req.route.path : req.path.split('/').slice(0, 3).join('/')}`)
  res.on('close', end)
  marked.run(entry, next)
}

/** Wraps `db` so each statement call is timed and logged with its SQL when it takes `limits.call` or longer. */
export function watch(db: DatabaseSync) {
  const prepare = db.prepare.bind(db)
  const exec = db.exec.bind(db)
  db.prepare = (sql) => {
    const statement = prepare(sql)
    const calls = statement as unknown as Record<string, (...values: unknown[]) => unknown>
    for (const name of ['all', 'get', 'run']) {
      const call = calls[name].bind(statement)
      calls[name] = (...values) => timed(sql, () => call(...values))
    }
    return statement
  }
  db.exec = (sql) => timed(sql, () => exec(sql))
  return db
}

function timed<T>(sql: string, call: () => T): T {
  const from = performance.now()
  try {
    return call()
  } finally {
    const ms = performance.now() - from
    if (ms >= limits.call) {
      const own = marked.getStore()
      log.warn('stall: a database call held up Dispatch', { ms: Math.round(ms), during: own ? own.name() : 'nothing marked', sql: sql.replace(/\s+/g, ' ').trim().slice(0, 400) })
    }
  }
}

let timer: Loop | null = null

/** Checks every `limits.every` ms whether the main process was blocked for `limits.held` ms or longer. */
export function start() {
  timer?.stop()
  let last = performance.now()
  timer = scheduler.every(limits.every, () => {
    const now = performance.now()
    const held = now - last - limits.every
    if (held >= limits.held) log.warn('stall: Dispatch was held up', { seconds: (held / 1000).toFixed(1), during: named([...underway, ...ended].filter((entry) => entry.from <= now - held)) })
    ended = []
    last = now
  })
}

/** Stops checking (when the server closes). */
export const stop = () => timer?.stop()
