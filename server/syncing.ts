import { createHash } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import * as log from './log.ts'
import * as scheduler from './scheduler.ts'
import { during } from './stalls.ts'
import { mayRead, whenShownAgain } from './onScreen.ts'
import { nobodysFault, unreachable } from './net/reach.ts'
import type { Failure } from './net/http.ts'
import { MINUTE_MS } from './text/dates.ts'

export type Kind = { area: string; table: 'calendars' | 'lists' | 'feeds'; one: string; many: string }

export type Found = { remote: string; name: string; color?: string | null; writable?: boolean }

export type Changes<R> = { all?: R[]; changed?: R[]; removed?: string[] }

export const rowId = (source: string, remote: string) => `${source}:${createHash('sha1').update(remote).digest('hex').slice(0, 16)}`

export function keepRows<F extends Found>(db: DatabaseSync, kind: Kind, source: string, found: F[], id: (found: F) => string = (f) => rowId(source, f.remote)) {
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

export function fetched(db: DatabaseSync, kind: Kind, id: string, { set = {}, orKept = {} }: { set?: Record<string, SQLInputValue>; orKept?: Record<string, SQLInputValue> } = {}) {
  db.prepare(`UPDATE ${kind.table} SET checked = ?, failures = 0, error = NULL${assignments(set, orKept)} WHERE id = ?`)
    .run(new Date().toISOString(), ...Object.values(set), ...Object.values(orKept), id)
}

const failuresOf = (db: DatabaseSync, kind: Kind, id: string) =>
  (db.prepare(`SELECT failures FROM ${kind.table} WHERE id = ?`).get(id) as { failures: number } | undefined)?.failures ?? 0

export function failed(db: DatabaseSync, kind: Kind, id: string, { message, error, set = {} }: { message: string | null; error: unknown; set?: Record<string, SQLInputValue> }) {
  db.prepare(`UPDATE ${kind.table} SET checked = ?, failures = failures + 1, error = ?${assignments(set, {})} WHERE id = ?`)
    .run(new Date().toISOString(), message, ...Object.values(set), id)
  log.failing(`${kind.area} ${id}`, `${kind.area}: could not fetch`, { [kind.one]: id, error })
}

const workingAgain = (kind: Kind, id: string) => log.workingAgain(`${kind.area} ${id}`, kind.area, { [kind.one]: id })

export type Site = { goneMessage: string; longestWait: number }

const GONE = 410

const missing = (error: Failure) => error.status === 404 || error.status === GONE

const whatSiteAsks = (error: Failure, site: Site) => ({
  gone: error.status === GONE ? 1 : 0,
  due: error.wait ? new Date(Date.now() + Math.min(error.wait, site.longestWait)).toISOString() : null,
})

function failureMessage(db: DatabaseSync, kind: Kind, id: string, error: Failure, site: Site | undefined) {
  if (site && error.status === GONE) return site.goneMessage
  if (unreachable(error) && !failuresOf(db, kind, id)) return null
  return error.message
}

export async function fetchInto<C>(db: () => DatabaseSync, kind: Kind, id: string, { changes, held = () => false, apply, removed, site }: { changes: () => Promise<C>; held?: () => boolean; apply: (changes: C) => boolean; removed?: () => Promise<boolean>; site?: Site }) {
  const from = Date.now()
  try {
    const found = await changes()
    if (held()) return false
    const changed = apply(found)
    workingAgain(kind, id)
    return changed
  } catch (caught) {
    const error = caught as Failure
    if (nobodysFault(error, from)) return false
    if (missing(error) && removed && (await removed())) return true
    failed(db(), kind, id, { message: failureMessage(db(), kind, id, error, site), error, set: site ? whatSiteAsks(error, site) : {} })
    return false
  }
}

export const leftAlone = ({ gone, due }: { gone: number; due: string | null }, now = Date.now()) => Boolean(gone) || Boolean(due && Date.parse(due) > now)

export const dueAgain = ({ checked, failures }: { checked: string | null; failures: number }, every: number, longest: number, now = Date.now()) =>
  !checked || Date.parse(checked) + scheduler.backoff(every, failures, longest) <= now

export function occasionally(ms: number, fn: () => Promise<boolean>) {
  let last = 0
  return async () => {
    if (Date.now() - last <= ms) return false
    const result = await fn()
    last = Date.now()
    return result
  }
}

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

export function rounds(area: string, round: () => Promise<unknown>, { every = MINUTE_MS, firstAfter = 0 } = {}): scheduler.Loop {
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
