/*
 * What calendars, task lists and feeds share in being fetched into their copy: a row for each one a source has, what a
 * fetch brought taken in, the row marked fetched or failing, and the rounds that fetch each one when it is due.
 */
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import * as log from './log.ts'
import * as scheduler from './scheduler.ts'
import { during } from './stalls.ts'
import { mayRead, whenShownAgain } from './onScreen.ts'
import { sleptSince, unreachable } from './net/reach.ts'

/**
 * What is fetched: the `area`, which the log and the rounds say, the `table` of its rows, and what `one` of them and `many`
 * are called there.
 */
export type Kind = { area: string; table: 'calendars' | 'lists' | 'feeds'; one: string; many: string }

/** A calendar or task list as its source lists it. */
export type Found = { remote: string; name: string; color?: string | null; writable?: boolean }

/** What a source says changed: everything it has (`all`), or what `changed` and what was `removed`. */
export type Changes<R> = { all?: R[]; changed?: R[]; removed?: string[] }

/**
 * Keeps a row of `kind`'s table for each of `found`, a source's, by the ID `id` gives it; returns the IDs of the source's
 * rows it no longer has, `gone`, and whether one `came`.
 */
export function keepRows<F extends Found>(db: DatabaseSync, kind: Kind, source: string, found: F[], id: (found: F) => string) {
  const before = new Set((db.prepare(`SELECT id FROM ${kind.table} WHERE source = ?`).all(source) as { id: string }[]).map((r) => r.id))
  const ids: Set<string> = new Set()
  for (const one of found) {
    const rowId = id(one)
    ids.add(rowId)
    db.prepare(
      `INSERT INTO ${kind.table} (id, source, remote, name, color, writable) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET remote = excluded.remote, name = excluded.name, color = coalesce(excluded.color, color), writable = excluded.writable`,
    ).run(rowId, source, one.remote, one.name, one.color ?? null, one.writable ? 1 : 0)
  }
  return { gone: [...before].filter((old) => !ids.has(old)), came: [...ids].some((i) => !before.has(i)) }
}

/**
 * Asks each of `accounts` for what it has, by `listsOf(account)`, unless that is null, and has `keep(account ID, found)`
 * keep it, which returns whether any came or went; an account that can't say is logged, once. Returns whether any did.
 */
export async function listEach<A extends { id: string }, F>(kind: Kind, accounts: A[], listsOf: (account: A) => (() => F[] | Promise<F[]>) | null | undefined, keep: (source: string, found: F[]) => boolean) {
  let changed = false
  for (const account of accounts) {
    const lists = listsOf(account)
    if (!lists) continue
    try {
      changed = keep(account.id, await lists()) || changed
    } catch (error) {
      log.failing(`${kind.area} ${account.id}`, `${kind.area}: could not list an account’s ${kind.many}`, { account: account.id, error })
    }
  }
  return changed
}

/**
 * Takes what a source says changed into the copy: each one given is `keep`, and `drop` takes out each `removed`, and what
 * the copy `had` that `all` doesn't give or `dropped` says goes. `keys` says which of the copy's each one given is. Returns
 * whether anything changed.
 */
export function applyChanges<R>({ all, changed = [], removed = [] }: Changes<R>, { had, keys, drop, keep, dropped = () => false }: { had: string[]; keys: (one: R) => string[]; drop: (key: string) => void; keep: (one: R) => void; dropped?: (key: string) => boolean }) {
  const given = [...(all ?? []), ...changed]
  const present = new Set(given.flatMap(keys))
  const gone = [...removed, ...had.filter((key) => (all && !present.has(key)) || dropped(key))]
  gone.forEach(drop)
  given.forEach(keep)
  return Boolean(all || changed.length || gone.length)
}

const assignments = (set: Record<string, SQLInputValue>, orKept: Record<string, SQLInputValue>) => [
  ...Object.keys(set).map((column) => `, ${column} = ?`),
  ...Object.keys(orKept).map((column) => `, ${column} = coalesce(?, ${column})`),
].join('')

/**
 * Marks a row fetched now, with no failures, and `set` on it, and `orKept`, unless null.
 */
export function fetched(db: DatabaseSync, kind: Kind, id: string, { set = {}, orKept = {} }: { set?: Record<string, SQLInputValue>; orKept?: Record<string, SQLInputValue> } = {}) {
  db.prepare(`UPDATE ${kind.table} SET checked = ?, failures = 0, error = NULL${assignments(set, orKept)} WHERE id = ?`)
    .run(new Date().toISOString(), ...Object.values(set), ...Object.values(orKept), id)
}

const failuresOf = (db: DatabaseSync, kind: Kind, id: string) =>
  (db.prepare(`SELECT failures FROM ${kind.table} WHERE id = ?`).get(id) as { failures: number } | undefined)?.failures ?? 0

/**
 * Marks a row failed now, saying `message` (null says nothing yet), one more time, with `set` on it, and logs `error` once.
 */
export function failed(db: DatabaseSync, kind: Kind, id: string, { message, error, set = {} }: { message: string | null; error: unknown; set?: Record<string, SQLInputValue> }) {
  db.prepare(`UPDATE ${kind.table} SET checked = ?, failures = failures + 1, error = ?${assignments(set, {})} WHERE id = ?`)
    .run(new Date().toISOString(), message, ...Object.values(set), id)
  log.failing(`${kind.area} ${id}`, `${kind.area}: could not fetch`, { [kind.one]: id, error })
}

/** Logs that a row which failed was fetched again. */
const workingAgain = (kind: Kind, id: string) => log.recovered(`${kind.area} ${id}`) && log.info(`${kind.area}: working again`, { [kind.one]: id })

/**
 * For a table with `gone` and `due` columns, whose rows come from a site: what to say of a row the site says is `gone`
 * (410), which is then fetched only by hand, and the `longest` its Retry-After may keep a row from being fetched.
 */
export type LeaveAlone = { gone: string; longest: number }

// When a source last answered, even with a refusal: the network worked then.
let answered = 0
// A Mac just woken often has no network yet, and then reaches no source at all.
const QUIET = 5 * 60_000

const offline = (error: unknown) => unreachable(error) && Date.now() - answered > QUIET

/**
 * Fetches what changed in a row and takes it in: `changes()` asks its source, and `apply(changes)` takes them into the copy,
 * returning whether anything changed, unless `held()` says what waits for the server has the copy meanwhile. A row its
 * source no longer has (404, 410) asks `gone()` whether it went from the copy, as listing them again finds; any other
 * failure is marked on the row, and with `leaveAlone`, how long its site asks to be left alone, unless the Mac slept
 * through it or nothing has answered for a while. A source not reached says so only when it was missed the time before
 * too: a Mac just woken misses every source at once. Resolves to whether anything changed.
 */
export async function fetchInto<C>(db: () => DatabaseSync, kind: Kind, id: string, { changes, held = () => false, apply, gone, leaveAlone }: { changes: () => Promise<C>; held?: () => boolean; apply: (changes: C) => boolean; gone?: () => Promise<boolean>; leaveAlone?: LeaveAlone }) {
  const from = Date.now()
  try {
    const found = await changes()
    answered = Date.now()
    if (held()) return false
    const changed = apply(found)
    workingAgain(kind, id)
    return changed
  } catch (caught) {
    const error = caught as Error & { status?: number; wait?: number }
    if (sleptSince(from) || offline(error)) return false
    if (!unreachable(error)) answered = Date.now()
    if ((error.status === 404 || error.status === 410) && gone && (await gone())) return true
    const left = leaveAlone && error.status === 410
    const due = error.wait && leaveAlone ? new Date(Date.now() + Math.min(error.wait, leaveAlone.longest)).toISOString() : null
    const message = left ? leaveAlone.gone : unreachable(error) && !failuresOf(db(), kind, id) ? null : error.message
    failed(db(), kind, id, { message, error, set: leaveAlone ? { gone: left ? 1 : 0, due } : {} })
    return false
  }
}

/** Whether a row's site asked for it to be left alone: it is gone, or its `due` time is still ahead. */
export const leftAlone = ({ gone, due }: { gone: number; due: string | null }, now = Date.now()) => Boolean(gone) || Boolean(due && Date.parse(due) > now)

/**
 * Whether a row last fetched at `checked`, failing `failures` times since, is due again: every `every` ms, twice as long
 * after each failure, but never longer than `longest`.
 */
export const dueAgain = ({ checked, failures }: { checked: string | null; failures: number }, every: number, longest: number, now = Date.now()) =>
  !checked || Date.parse(checked) + Math.min(every * 2 ** failures, longest) <= now

/**
 * `fn`, done at most once every `ms`, counted from when it last resolved: until then, false.
 */
export function occasionally(ms: number, fn: () => Promise<boolean>) {
  let last = 0
  return async () => {
    if (Date.now() - last <= ms) return false
    const result = await fn()
    last = Date.now()
    return result
  }
}

/**
 * Runs `kind`'s rounds every minute: what `send` sends first, then its rows listed again (by `list`) once every quarter
 * of `longest`, then each row `rows` gives fetched (by `refresh`) when `due` says, one at a time; `changed` is called
 * when anything did.
 */
export function fetchRounds<R extends { id: string }>(
  kind: Kind,
  { send = async () => false, list, longest, rows, due, refresh, changed }: { send?: () => Promise<boolean>; list: () => Promise<boolean>; longest: number; rows: () => R[]; due: (row: R) => boolean; refresh: (id: string) => Promise<boolean>; changed: () => void },
) {
  const listAgain = occasionally(longest / 4, list)
  return rounds(kind.area, async () => {
    let anything = await send()
    anything = (await listAgain()) || anything
    if (mayRead(kind.area)) for (const row of rows()) if (due(row)) anything = (await refresh(row.id)) || anything
    if (anything) changed()
  })
}

/**
 * Runs `round` as the job `area` every `every` ms, the first time at once or `firstAfter` ms from now: one under way is not
 * begun again, and one that throws is logged.
 */
export function rounds(area: string, round: () => Promise<unknown>, { every = 60_000, firstAfter = 0 } = {}): scheduler.Loop {
  let busy = false
  const go = () =>
    during(area, async () => {
      if (busy) return
      busy = true
      try {
        await round()
      } catch (error) {
        log.warn(`${area}: could not check`, { error })
      } finally {
        busy = false
      }
    })
  whenShownAgain(area, go)
  const first = firstAfter ? scheduler.after(firstAfter, go) : (go(), null)
  const loop = scheduler.every(every, go)
  return {
    stop() {
      first?.stop()
      loop.stop()
    },
    get running() {
      return loop.running
    },
  }
}
