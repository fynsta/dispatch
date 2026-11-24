import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import { format } from 'node:util'
import { builtFrom } from './build.ts'
import { dataDir, packaged, version } from './platform.ts'

/*
 * Background activity and errors, one line each, in logs/dispatch.log in the app data folder:
 *   2026-10-21T17:20:03.120Z WARN  watcher: could not connect account=3f2a… host=imap.example.com retry=60s error="…"
 * Lines identify an account by ID and server, never by address, and never contain mail content. ERROR lines and errors
 * that are bugs include their stack. DISPATCH_DEBUG=imap,smtp adds the protocol conversation, which includes folder
 * names, addresses and search terms but never passwords, tokens or mail content.
 */

const LIMIT = 5 * 1024 * 1024 // bytes; past this the log restarts and the old one is kept as dispatch.old.log
let file: string | null = null
let size = 0

export type Fields = Record<string, unknown>

/** Starts writing the log in `dir` (default: the app data folder). Until it is open (e.g. in tests) lines are dropped. */
export function openLog(dir = join(dataDir(), 'logs')) {
  const first = !file
  mkdirSync(dir, { recursive: true })
  file = join(dir, 'dispatch.log')
  try {
    size = statSync(file).size
  } catch {
    size = 0
  }
  if (first) {
    // Lines also go to the terminal; a terminal closed under Dispatch must not kill it.
    process.stderr.on('error', () => {})
    // The monitor hook runs before the process dies from the exception anyway.
    process.on('uncaughtExceptionMonitor', (error, origin) => write('ERROR', 'uncaught exception', { origin, error }))
    // Handling the rejection stops plain Node from ending the whole server on it (Electron only warns); only the
    // operation that rejected fails.
    process.on('unhandledRejection', (error) => write('ERROR', 'unhandled rejection', { error }))
  }
  info('Dispatch started', { version: version(), commit: builtFrom(), electron: process.versions.electron, [process.platform]: release(), trace: process.env.DISPATCH_DEBUG })
}

/** The log file path, once the log is open. */
export const logFile = () => file

export type Logger = (text: string, fields?: Fields) => void

export const info: Logger = (text, fields) => write('INFO', text, fields)
export const warn: Logger = (text, fields) => write('WARN', text, fields)
export const error: Logger = (text, fields) => write('ERROR', text, fields)

const failures: Map<string, string | undefined> = new Map() // key → the error message last logged for it

/**
 * Warns about something that is retried repeatedly (e.g. a down server the UI polls every minute): logs when `key`
 * starts failing or fails with a different message, not on every attempt.
 */
export function failing(key: string, text: string, fields: Fields) {
  const reason = (fields.error as Error | undefined)?.message
  if (failures.has(key) && failures.get(key) === reason) return
  failures.set(key, reason)
  warn(text, fields)
}

/** Clears the `failing` state for `key`; returns true if it was failing. */
export const recovered = (key: string) => failures.delete(key)

/** Clears the `failing` state for `key` and, if it was failing, logs that `area` is working again. */
export function workingAgain(key: string, area: string, fields: Fields) {
  if (recovered(key)) info(`${area}: working again`, fields)
}

function write(level: string, text: string, fields: Fields = {}) {
  if (!file) return
  const stacks = Object.values(fields)
    .filter((v) => v instanceof Error && (level === 'ERROR' || isBug(v)))
    .flatMap((e) => e.stack?.split('\n').slice(1) ?? [])
  const pairs = Object.entries(fields).filter(([, v]) => v != null && v !== '')
  // Continuation lines of multi-line text (e.g. a server's answer) are indented so every entry starts its own line.
  const head = `${new Date().toISOString()} ${level.padEnd(5)} ${text.replace(/\r?\n/g, '\n    ')}${pairs.map(([k, v]) => ` ${k}=${value(v)}`).join('')}`
  const line = [head, ...stacks].join('\n') + '\n'
  process.stderr.write(line)
  try {
    const bytes = Buffer.byteLength(line)
    if (size + bytes > LIMIT) {
      size = 0
      renameSync(file, file.replace(/\.log$/, '.old.log'))
    }
    appendFileSync(file, line, { mode: 0o600 })
    size += bytes
  } catch {
    // A failing log must not break the code that logs.
  }
}

const isBug = (e: Error) => e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError

function value(v: unknown) {
  const text = v instanceof Error ? describe(v) : typeof v === 'string' ? v : JSON.stringify(v)
  return /^[^\s"=]+$/.test(text) ? text : JSON.stringify(text)
}

/** Describes an error briefly, with the server's answer: ImapFlow puts it in response*, nodemailer in code and response. */
function describe(e: Error & { errors?: Error[]; code?: unknown; responseStatus?: unknown; serverResponseCode?: unknown; responseText?: unknown; response?: unknown }): string {
  // A connection refused on every address of a host is an AggregateError with an empty message.
  const text = e.message || e.errors?.map(describe).join('; ') || e.name
  const details = [e.code, e.responseStatus, e.serverResponseCode, e.responseText ?? e.response].filter((d) => d && !text.includes(String(d)))
  return details.length ? `${text} (${details.join(', ')})` : text
}

const traced = (what: string) => (process.env.DISPATCH_DEBUG ?? '').split(',').some((name) => name.trim() === what)

/**
 * Traces AI search (with DISPATCH_DEBUG=ai, and always when not packaged): the question, the searches tried and kept and
 * how many results each found, but no mail content.
 */
export function aiTrace(text: string, fields?: Fields) {
  if (traced('ai') || !packaged()) write('TRACE', `ai: ${text}`, fields)
}

/** ImapFlow's logger option: off, or with DISPATCH_DEBUG=imap a logger that writes the account's IMAP conversation. */
export function imapTrace(account: { id: string }) {
  if (!traced('imap')) return { logger: false as const }
  const line = ({ src, msg, cid, err }: { src?: string; msg?: string; cid?: string; err?: unknown }) =>
    write('TRACE', `imap: ${src === 'c' ? 'C: ' : src === 's' ? 'S: ' : ''}${msg ?? ''}`, { account: account.id, cid, error: err })
  // FETCH responses contain mail content and arrive at ImapFlow's trace level, which this logger skips.
  return { logger: { debug: line, info: line, warn: line, error: line, fatal: line, isLevelEnabled: (level: string) => level !== 'trace' } }
}

/** Nodemailer options that, with DISPATCH_DEBUG=smtp, write the account's SMTP conversation. */
export function smtpTrace(account: { id: string }) {
  if (!traced('smtp')) return {}
  const line = ({ tnx, cid }: { tnx?: string; cid?: string } = {}, message = '', ...args: unknown[]) =>
    write('TRACE', `smtp: ${tnx === 'client' ? 'C: ' : tnx === 'server' ? 'S: ' : ''}${format(message, ...args)}`, { account: account.id, cid })
  // transactionLog logs commands and replies only; nodemailer's debug option would log the message body too.
  return { transactionLog: true, logger: Object.fromEntries(['trace', 'debug', 'info', 'warn', 'error', 'fatal'].map((level) => [level, line])) }
}
