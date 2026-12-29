import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import * as log from './log.ts'
import { isDown as accountDown, refusedForNow, sleptSince, unreachable } from './net/reach.ts'
import * as scheduler from './scheduler.ts'
import { t } from './text/words.ts'
import { phrase } from './text/i18n.ts'
import { SECOND_MS } from './text/dates.ts'

export const TRIES = 10
const RETRY = 30 * SECOND_MS

export type Listed = { id: string; line: string; accountId?: string; place: string; what: string }

const every: Set<{ resume(): void; listed(): Listed[]; callOff(id: string): Promise<boolean> }> = new Set()

export const resumeEvery = () => every.forEach((made) => made.resume())

export const waitingEverywhere = () => [...every].flatMap((made) => made.listed())

const listeners: Set<() => void> = new Set()
export const onWaiting = (listener: () => void) => void listeners.add(listener)
const waitingChanged = () => listeners.forEach((listener) => listener())

export async function callOffAnywhere(id: string) {
  for (const made of every) if (await made.callOff(id)) return true
  return false
}

const askedWait = (error: unknown) => (error as { wait?: number }).wait || undefined

export type Stop = { why: 'down' | 'later'; error: Error }

export type Reach = { isDown(line: string): boolean; wentDown(line: string): unknown; cameBack(line: string): unknown }
export type Entry = { id: unknown; action: { kind?: unknown } }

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
  reach?: Reach
  retry?: number
}

export function queue<E extends Entry, R>(area: Area<E, R>) {
  const { name, next, lines, drop, apply, did = () => {}, refuse, begin, end, owner = () => null, describe, notice = () => {} } = area
  const running: Map<string, Promise<Ran<E>>> = new Map()
  const stopped: Set<string> = new Set()
  const doing: Map<string, E['id']> = new Map()
  const tried: Map<E['id'], number> = new Map()
  const retries: Map<string, { retry: scheduler.Loop; at: number }> = new Map()
  const named: Map<string, string | null | undefined> = new Map()
  const downs: Set<string> = new Set()
  const reach: Reach = area.reach ?? { isDown: (line) => downs.has(line), wentDown: (line) => downs.add(line), cameBack: (line) => downs.delete(line) }
  const say = (text: string, owner: string | null | undefined, refused?: string, alert?: boolean) => owner && notice(t(text, { name: owner, refused }), alert)

  function start(line: string): Promise<Ran<E>> {
    const going = running.get(line)
    if (going) return going
    const run = work(line).finally(() => {
      running.delete(line)
      if (!stopped.has(line) && ready(line)) start(line)
    })
    running.set(line, run)
    run.catch((error) => log.warn(`${name}: could not do what waited`, { line, error }))
    return run
  }

  function ready(line: string) {
    const entry = next(line)
    const until = entry && area.heldUntil?.(entry)
    if (!until || until <= Date.now()) return entry
    later(line, until - Date.now())
    return null
  }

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
      run = begin?.(line) as R | undefined
      if (run instanceof Promise) run = await run
    } catch (error) {
      if (unreachable(error)) stop = unreached(line, null, error, from)
      else if (refusedForNow(error)) {
        log.warn(`${name}: the server could not begin just now`, { line, error })
        stop = { why: 'later', error: (error as Error) }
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
          if (refusedForNow(error) && times < TRIES) {
            log.warn(`${name}: the server could not do it just now`, { line, kind: entry.action.kind, tried: times, error })
            tried.set(entry.id, times)
            stop = { why: 'later', error: (error as Error) }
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
    if (refused.length && describe) {
      const said = refused.map((entry) => `${describe(entry.action)} (${entry.error.message})`).join('; ')
      say(wasDown ? OFFLINE.backRefused : OFFLINE.refused, who, said, true)
    } else if (wasDown && !stop && done.length) say(OFFLINE.back, who)
    if (!stop && wasDown) {
      reach.cameBack(line)
      named.delete(line)
    }
    log.info(`${name}: done what waited`, { line, done: done.length, refused: refused.length, stopped: stop?.why ?? null })
    waitingChanged()
    return { done, refused, stopped: stop }
  }

  function unreached(line: string, entry: E | null, error: unknown, from = Date.now()): Stop {
    if (sleptSince(from)) {
      later(line)
      return { why: 'later', error: (error as Error) }
    }
    if (!reach.isDown(line)) {
      const told = accountDown(area.accountOf?.(line, entry, error) ?? '')
      const who = told ? null : owner(line, entry, error)
      say(OFFLINE.down, who)
      named.set(line, who)
    }
    reach.wentDown(line)
    later(line)
    return { why: 'down', error: (error as Error) }
  }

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
        return { id: `${name}:${entry.id}`, line, ...(accountId && { accountId }), place: owner(line, entry) ?? '', what: describe?.(entry.action) ?? '' }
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
    held: (line: string) => running.has(line) || Boolean(next(line)),
    doing: (line: string) => doing.get(line) ?? null,
    running: (line: string) => running.get(line) ?? null,
    isDown: (line: string) => reach.isDown(line),
    async settled() {
      while (running.size) await Promise.all([...running.values()].map((run) => run.catch(() => {})))
    },
    resume,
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

export const SAID = { create: phrase('Make “{title}”'), update: phrase('Change “{title}”'), remove: phrase('Delete “{title}”') }
export const OFFLINE = {
  down: phrase('{name} is offline. Your changes wait until it’s back.'),
  back: phrase('{name} is back.'),
  refused: phrase('{name} refused: {refused}.'),
  backRefused: phrase('{name} is back but refused: {refused}.'),
}
export const CALLED_OFF = phrase('Called off')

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
export const standIn = () => `${STAND_IN}${randomUUID()}`
export const standsIn = (id: string | null | undefined) => String(id ?? '').startsWith(STAND_IN)

export function standIns() {
  const ids: Map<string, string> = new Map()
  return {
    current: (id: string) => ids.get(id) ?? id,
    renamed: (from: string, to: string) => {
      for (const [id, now] of ids) if (now === from) ids.set(id, to)
      ids.set(from, to)
    },
    forget: () => ids.clear(),
  }
}
