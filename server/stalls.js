import { AsyncLocalStorage } from 'node:async_hooks'
import { performance } from 'node:perf_hooks'
import * as log from './log.js'
import * as scheduler from './scheduler.js'

/*
 * What holds Dispatch up. The server runs in the app's main process, so work that keeps it busy for seconds freezes the
 * whole app. Two lines say what it was:
 *   WARN  stall: a database call held up Dispatch ms=4210 during="GET /api/meeting" sql="SELECT o.* FROM occurrences …"
 *   WARN  stall: Dispatch was held up seconds=4.3 during="GET /api/meeting, sync"
 * `during` names the request or job the call was made for, and those under way while it was held up, as `requests` and
 * `during` mark them. The SQL is the statement alone, whose values are given apart, so it says nothing of the mail.
 */

export const limits = { call: 1000, held: 3000, every: 500 } // in milliseconds; tests shorten them

const marked = new AsyncLocalStorage()
const underway = new Set() // { name: () => string, from, to }
let ended = [] // those that ended since the last look, which may be what held it up

function mark(name) {
  const entry = { name, from: performance.now() }
  underway.add(entry)
  const end = () => underway.delete(entry) && ended.push(entry)
  return { entry, end }
}

const named = (entries) => [...new Set(entries.map((e) => e.name()))].join(', ') || 'nothing marked'

/** Runs `fn` as the job `label`, such as 'calendars', which what it holds up is logged with, until it settles. */
export function during(label, fn) {
  const { entry, end } = mark(() => label)
  let result
  try {
    result = marked.run(entry, fn)
  } catch (error) {
    end()
    throw error
  }
  Promise.resolve(result).then(end, end)
  return result
}

/**
 * Express middleware: each request as its method and route, such as `GET /api/meeting`, until it is answered; the
 * window's news stream, open for as long as the window is, isn't counted.
 */
export function requests(req, res, next) {
  if (req.path === '/api/events') return next()
  // The route, not the path, which may name a folder or an address; it is known once the request is routed.
  const { entry, end } = mark(() => `${req.method} ${req.route ? req.baseUrl + req.route.path : req.path.split('/').slice(0, 3).join('/')}`)
  res.on('close', end)
  marked.run(entry, next)
}

/** `db` with each of its statements' calls timed, and logged with its SQL when it takes `limits.call` or longer. */
export function watch(db) {
  const prepare = db.prepare.bind(db)
  const exec = db.exec.bind(db)
  db.prepare = (sql) => {
    const statement = prepare(sql)
    for (const name of ['all', 'get', 'run']) {
      const call = statement[name].bind(statement)
      statement[name] = (...values) => timed(sql, () => call(...values))
    }
    return statement
  }
  db.exec = (sql) => timed(sql, () => exec(sql))
  return db
}

function timed(sql, call) {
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

let timer = null

/** Starts looking every `limits.every` whether the main process was held up for `limits.held` or longer. */
export function start() {
  timer?.stop()
  let last = performance.now()
  timer = scheduler.every(limits.every, () => {
    const now = performance.now()
    const held = now - last - limits.every
    if (held >= limits.held) log.warn('stall: Dispatch was held up', { seconds: (held / 1000).toFixed(1), during: named([...underway, ...ended].filter((e) => e.from <= now - held)) })
    ended = []
    last = now
  })
}

/** Stops looking, as when the server closes. */
export const stop = () => timer?.stop()
