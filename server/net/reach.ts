import { subscribe } from 'node:diagnostics_channel'
import { t } from '../text/words.ts'
import type { Socket } from 'node:net'
import { isPrivate } from './public-only.ts'
import { MINUTE_MS, SECOND_MS } from '../text/dates.ts'

const CODES = new Set(
  ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'EPIPE', 'ECONNABORTED']
    .concat(['NoConnection', 'ETIMEOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'ECONNECTION', 'EDNS', 'ESOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']),
)

type Failure = { code?: string; errors?: unknown[]; cause?: unknown; message?: string; name?: string; serverResponseCode?: string; responseText?: string; responseCode?: number; status?: number; reasons?: string[]; unreachable?: boolean }

const RATE_LIMITED = ['rateLimitExceeded', 'userRateLimitExceeded']

export function unreachable(error: unknown): boolean {
  if (!error) return false
  const e = (error as Failure)
  if (e.unreachable || CODES.has(e.code ?? '')) return true
  // A connection refused on every address of a host is an AggregateError; fetch puts the cause under `cause`.
  if (e.errors?.length) return e.errors.every(unreachable)
  if (e.cause && e.cause !== error) return unreachable(e.cause)
  return /^(Connection not available|Socket closed unexpectedly|Unexpected close|fetch failed)/i.test(e.message ?? '')
}

export const notReached = (host: string) => (error: Error) => {
  throw Object.assign(new Error(error.name === 'TimeoutError' ? t('{host} took too long to answer.', { host }) : t('Couldn’t reach {host}.', { host }), { cause: error }), { unreachable: true })
}

export const UPLOADING = 10 * MINUTE_MS

export const fetchFrom = (host: string, url: string | URL, init: RequestInit = {}, within = 30 * SECOND_MS) =>
  fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(within) }).catch(notReached(host))

export function refusedForNow(error: unknown) {
  if (!error || unreachable(error)) return false
  const e = (error as Failure)
  if (e.status === 429 || e.status === 503 || (e.status === 403 && e.reasons?.some((reason) => RATE_LIMITED.includes(reason)))) return true
  if (e.responseCode && e.responseCode >= 400 && e.responseCode < 500) return true
  if (['UNAVAILABLE', 'INUSE', 'SERVERBUG', 'LIMIT'].includes(String(e.serverResponseCode).toUpperCase())) return true
  return /too many simultaneous connections|temporar|try again later|request is throttled|\[(?:UNAVAILABLE|INUSE|SERVERBUG)\]/i.test(String(e.responseText ?? ''))
}

export function retryAfter(headers: Headers | { get(name: string): string | null }) {
  const value = headers.get('retry-after')?.trim() ?? ''
  if (/^\d+$/.test(value)) return Number(value) * SECOND_MS
  const at = Date.parse(value)
  return Number.isNaN(at) ? 0 : Math.max(0, at - Date.now())
}

const down: Set<string> = new Set()
const listeners: Set<(accountId: string, up: boolean) => void> = new Set()

export const isDown = (accountId: string) => down.has(accountId)

export const downList = () => [...down]

export function onChange(listener: (accountId: string, up: boolean) => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function wentDown(accountId: string) {
  if (down.has(accountId)) return
  down.add(accountId)
  listeners.forEach((listener) => listener(accountId, false))
}

const SLEPT = 5 * MINUTE_MS

export const sleptSince = (from: number) => Date.now() - from > SLEPT

export function missed(accountId: string, error: unknown, from: number) {
  if (unreachable(error) && !sleptSince(from)) wentDown(accountId)
}

let answeredFromTheWeb = 0
let webAnswers = false
const QUIET = 5 * MINUTE_MS

const onTheWeb = (socket: Socket) => Boolean(socket.remoteAddress && !isPrivate(socket.remoteAddress, socket.remoteFamily ?? ''))

// Node tells here of every connection this process opens, fetch's, IMAP's and SMTP's alike. Some networks let a connection open and reset it at the TLS handshake.
subscribe('net.client.socket', (message) => {
  const { socket } = message as { socket: Socket }
  let connected = false
  socket.once('connect', () => (connected = true))
  socket.once('secureConnect', () => {
    if (!onTheWeb(socket)) return
    answeredFromTheWeb = Date.now()
    webAnswers = true
  })
  socket.once('close', (hadError: boolean) => hadError && !connected && (webAnswers = false))
})

export const nobodysFault = (error: unknown, from: number) => sleptSince(from) || (unreachable(error) && Date.now() - answeredFromTheWeb > QUIET)

export const mailCutOff = () => down.size > 0 && webAnswers

export function cameBack(accountId: string) {
  if (!down.delete(accountId)) return
  listeners.forEach((listener) => listener(accountId, true))
}

export function reset() {
  down.clear()
  answeredFromTheWeb = 0
  webAnswers = false
}
