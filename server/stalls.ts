import { AsyncLocalStorage } from 'node:async_hooks'
import { performance } from 'node:perf_hooks'
import * as log from './log.ts'
import * as scheduler from './scheduler.ts'
import type { ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { Loop } from './scheduler.ts'
import { SECOND_MS } from './text/dates.ts'

export const limits = { call: SECOND_MS, held: 3 * SECOND_MS, every: SECOND_MS / 2 }

export type Entry = { name: () => string; from: number }

const marked: AsyncLocalStorage<Entry> = new AsyncLocalStorage()
const underway: Set<Entry> = new Set()
let ended: Entry[] = []

function mark(name: () => string) {
  const entry = { name, from: performance.now() }
  underway.add(entry)
  const end = () => underway.delete(entry) && ended.push(entry)
  return { entry, end }
}

const named = (entries: Entry[]) => [...new Set(entries.map((entry) => entry.name()))].join(', ') || 'nothing marked'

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

export function requests(req: { method: string; path: string; baseUrl: string; route?: { path: string } }, res: ServerResponse, next: () => void) {
  if (req.path === '/api/events') return next()
  const { entry, end } = mark(() => `${req.method} ${req.route ? req.baseUrl + req.route.path : req.path.split('/').slice(0, 3).join('/')}`)
  res.on('close', end)
  marked.run(entry, next)
}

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

export function start() {
  timer?.stop()
  let last = performance.now()
  let cpu = process.threadCpuUsage()
  timer = scheduler.every(limits.every, () => {
    const now = performance.now()
    const used = process.threadCpuUsage(cpu)
    // The clock keeps running while the computer sleeps; only the CPU time spent shows this thread was busy.
    const held = Math.min(now - last, (used.user + used.system) / 1000) - limits.every
    if (held >= limits.held) log.warn('stall: Dispatch was held up', { seconds: (held / SECOND_MS).toFixed(1), during: named([...underway, ...ended].filter((entry) => entry.from <= now - held)) })
    ended = []
    last = now
    cpu = process.threadCpuUsage()
  })
}

export const stop = () => timer?.stop()
