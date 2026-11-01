/*
 * Which accounts' servers cannot be reached: no network, or the host not answering. The mail, calendar, task and contact
 * servers' clients mark an account so when a connection fails that way and clear it when one succeeds; outbox.js and
 * queue.js keep what the user does meanwhile. A refused
 * password or sign-in is not this: trying again later would not help.
 */

import { t } from './words.js'

// What Node, ImapFlow and Nodemailer call a connection that never came, or broke.
const CODES = new Set(
  ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'EPIPE', 'ECONNABORTED']
    // ImapFlow's, Nodemailer's, and fetch's.
    .concat(['NoConnection', 'ETIMEOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'ECONNECTION', 'EDNS', 'ESOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']),
)

/** Whether `error` says the server could not be reached, rather than that it refused. */
export function unreachable(error) {
  if (!error) return false
  if (CODES.has(error.code)) return true
  // A connection refused on every address the host has comes as an AggregateError; fetch puts the cause under `cause`.
  if (error.errors?.length) return error.errors.every(unreachable)
  if (error.cause && error.cause !== error) return unreachable(error.cause)
  return /^(Connection not available|Socket closed unexpectedly|Unexpected close|fetch failed)/i.test(error.message ?? '')
}

/** For a fetch's `.catch`: throws that `host` could not be reached, or took too long, keeping why for `unreachable`. */
export const notReached = (host) => (error) => {
  throw new Error(error.name === 'TimeoutError' ? t('{host} took too long to answer.', { host }) : t('Could not reach {host}.', { host }), { cause: error })
}

/**
 * Whether `error` says the server could not do it just now, though it answered: too many connections open, a passing
 * problem. Asked again a little later it would do it, unlike what it refuses.
 */
export function passing(error) {
  if (!error || unreachable(error)) return false
  if (['UNAVAILABLE', 'INUSE', 'SERVERBUG', 'LIMIT'].includes(String(error.serverResponseCode).toUpperCase())) return true
  return /too many simultaneous connections|temporar|try again later|\[(?:UNAVAILABLE|INUSE|SERVERBUG)\]/i.test(String(error.responseText ?? ''))
}

const down = new Set() // account ids
const listeners = new Set()

/** Whether the account's server could not be reached the last time Dispatch tried. */
export const isDown = (accountId) => down.has(accountId)

/** The accounts whose servers cannot be reached now. */
export const downList = () => [...down]

/** Hears `(accountId, up)` whenever an account goes offline or comes back. */
export function onChange(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Marks the account unreachable. */
export function wentDown(accountId) {
  if (down.has(accountId)) return
  down.add(accountId)
  listeners.forEach((l) => l(accountId, false))
}

/** Marks the account reachable again. */
export function cameBack(accountId) {
  if (!down.delete(accountId)) return
  listeners.forEach((l) => l(accountId, true))
}

/** For tests: forgets which accounts were down. */
export const reset = () => down.clear()
