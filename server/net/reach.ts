/*
 * Tracks which accounts' servers are unreachable (no network, or the host not answering). The mail, calendar, task and
 * contact clients mark an account down when a connection fails that way and clear it on success; outbox.js and queue.js
 * hold the user's changes meanwhile. A rejected password or sign-in is not unreachability: retrying wouldn't help.
 */

import { t } from '../text/words.ts'

// Error codes that Node, ImapFlow, Nodemailer and fetch use for a connection that failed or dropped.
const CODES = new Set(
  ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'EPIPE', 'ECONNABORTED']
    // ImapFlow, Nodemailer and fetch.
    .concat(['NoConnection', 'ETIMEOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'ECONNECTION', 'EDNS', 'ESOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']),
)

/** The fields the mail, DAV and HTTP clients add to the errors they throw. */
type Failure = { code?: string; errors?: unknown[]; cause?: unknown; message?: string; name?: string; serverResponseCode?: string; responseText?: string; unreachable?: boolean }

/** Whether `error` means the server could not be reached, as opposed to refusing. */
export function unreachable(error: unknown): boolean {
  if (!error) return false
  const e = (error as Failure)
  if (e.unreachable || CODES.has(e.code ?? '')) return true
  // A connection refused on every address of a host is an AggregateError; fetch puts the cause under `cause`.
  if (e.errors?.length) return e.errors.every(unreachable)
  if (e.cause && e.cause !== error) return unreachable(e.cause)
  return /^(Connection not available|Socket closed unexpectedly|Unexpected close|fetch failed)/i.test(e.message ?? '')
}

/** For a fetch's `.catch`: throws "could not reach" or "took too long", which `unreachable` holds, as no answer came. */
export const notReached = (host: string) => (error: Error) => {
  throw Object.assign(new Error(error.name === 'TimeoutError' ? t('{host} took too long to answer.', { host }) : t('Couldn’t reach {host}.', { host }), { cause: error }), { unreachable: true })
}

/** Whether `error` means the server answered but couldn't do it just now (e.g. too many connections); a retry later would succeed, unlike a refusal. */
export function passing(error: unknown) {
  if (!error || unreachable(error)) return false
  const e = (error as Failure)
  if (['UNAVAILABLE', 'INUSE', 'SERVERBUG', 'LIMIT'].includes(String(e.serverResponseCode).toUpperCase())) return true
  return /too many simultaneous connections|temporar|try again later|\[(?:UNAVAILABLE|INUSE|SERVERBUG)\]/i.test(String(e.responseText ?? ''))
}

const down: Set<string> = new Set() // account ids
const listeners: Set<(accountId: string, up: boolean) => void> = new Set()

/** Whether the account's server was unreachable at the last attempt. */
export const isDown = (accountId: string) => down.has(accountId)

/** The accounts currently unreachable. */
export const downList = () => [...down]

/** Calls `listener(accountId, up)` whenever an account goes offline or comes back. */
export function onChange(listener: (accountId: string, up: boolean) => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function wentDown(accountId: string) {
  if (down.has(accountId)) return
  down.add(accountId)
  listeners.forEach((listener) => listener(accountId, false))
}

// Longer than any connection or fetch takes awake.
const SLEPT = 5 * 60_000

/**
 * Whether an attempt begun at `from` (ms) ran through a sleep. A sleeping Mac wakes for seconds at a time, and what it
 * began then times out at the next wake: no fault of the server's.
 */
export const sleptSince = (from: number) => Date.now() - from > SLEPT

/** Marks the account offline when `error` means its server couldn't be reached by an attempt begun at `from`, awake. */
export function missed(accountId: string, error: unknown, from: number) {
  if (unreachable(error) && !sleptSince(from)) wentDown(accountId)
}

// When a server last answered, even with a refusal: the network worked then.
let answered = 0
const QUIET = 5 * 60_000

export const heard = () => {
  answered = Date.now()
}

/**
 * Whether an attempt begun at `from` failed through no fault of its server's: the Mac slept through it, or no server
 * has answered for a while, as just after waking. A refusal is an answer.
 */
export function nobodysFault(error: unknown, from: number) {
  if (sleptSince(from)) return true
  if (unreachable(error)) return Date.now() - answered > QUIET
  heard()
  return false
}

export function cameBack(accountId: string) {
  heard()
  if (!down.delete(accountId)) return
  listeners.forEach((listener) => listener(accountId, true))
}

/** For tests: clears the down accounts. */
export const reset = () => down.clear()
