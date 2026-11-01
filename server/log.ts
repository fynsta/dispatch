import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import { format } from 'node:util'
import { builtFrom } from './build.ts'
import { dataDir, packaged, version } from './platform.ts'

/*
 * What Dispatch does in the background and what goes wrong there, a line each, in logs/dispatch.log in the app data folder:
 *   2026-10-21T17:20:03.120Z WARN  watcher: could not connect account=3f2a… host=imap.example.com retry=60s error="…"
 * Lines name an account by its ID and server, never by its address, and never say what mail says. ERROR lines, and errors
 * that are bugs, carry their stack. DISPATCH_DEBUG=imap,smtp adds the conversation with those servers, which names folders,
 * addresses and search terms, but still leaves out passwords, tokens and the mail itself.
 */

const LIMIT = 5 * 1024 * 1024 // bytes, after which the log starts again and the old one is kept as dispatch.old.log
let file: string | null = null
let size = 0

export type Fields = Record<string, unknown>

/** Starts writing the log, in `dir` or the app data folder; until it is open, as in tests, lines go nowhere. */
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
    // Lines go to the terminal too, when there is one; a terminal closed under Dispatch must not end it.
    process.stderr.on('error', () => {})
    // Written before the process ends, as it then would anyway.
    process.on('uncaughtExceptionMonitor', (error, origin) => write('ERROR', 'uncaught exception', { origin, error }))
    // A promise rejected with nobody to hear it fails what made it alone: plain Node would end the whole server on it,
    // where Electron only warns.
    process.on('unhandledRejection', (error) => write('ERROR', 'unhandled rejection', { error }))
  }
  info('Dispatch started', { version: version(), commit: builtFrom(), electron: process.versions.electron, [process.platform]: release(), trace: process.env.DISPATCH_DEBUG })
}

/** The file the log is written to, once it is open. */
export const logFile = () => file

export type Logger = (text: string, fields?: Fields) => void

export const info: Logger = (text, fields) => write('INFO', text, fields)
export const warn: Logger = (text, fields) => write('WARN', text, fields)
export const error: Logger = (text, fields) => write('ERROR', text, fields)

const failures: Map<string, string | undefined> = new Map() // key → the error last logged for it

/**
 * A warning about something tried again and again, such as a server that is down while the UI asks every minute:
 * logged when `key` starts failing and when it fails differently, not every time.
 */
export function failing(key: string, text: string, fields: Fields) {
  const reason = (fields.error as Error | undefined)?.message
  if (failures.has(key) && failures.get(key) === reason) return
  failures.set(key, reason)
  warn(text, fields)
}

/** Ends what `failing` said about `key`; true if it was failing. */
export const recovered = (key: string) => failures.delete(key)

function write(level: string, text: string, fields: Fields = {}) {
  if (!file) return
  const stacks = Object.values(fields)
    .filter((v) => v instanceof Error && (level === 'ERROR' || isBug(v)))
    .flatMap((e) => e.stack?.split('\n').slice(1) ?? [])
  const pairs = Object.entries(fields).filter(([, v]) => v != null && v !== '')
  // Text of several lines, such as a server's answer, goes on indented like a stack, so that every entry starts a line.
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
    // A log that cannot be written must not stop what it describes.
  }
}

const isBug = (e: Error) => e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError

function value(v: unknown) {
  const text = v instanceof Error ? describe(v) : typeof v === 'string' ? v : JSON.stringify(v)
  return /^[^\s"=]+$/.test(text) ? text : JSON.stringify(text)
}

/**
 * An error in a few words, with what the server answered: ImapFlow puts that in response*, nodemailer in code and response.
 */
function describe(e: Error & { errors?: Error[]; code?: unknown; responseStatus?: unknown; serverResponseCode?: unknown; responseText?: unknown; response?: unknown }): string {
  // A connection refused on every address the host has comes as an AggregateError, whose own message is empty.
  const text = e.message || e.errors?.map(describe).join('; ') || e.name
  const details = [e.code, e.responseStatus, e.serverResponseCode, e.responseText ?? e.response].filter((d) => d && !text.includes(String(d)))
  return details.length ? `${text} (${details.join(', ')})` : text
}

const traced = (what: string) => (process.env.DISPATCH_DEBUG ?? '').split(',').some((name) => name.trim() === what)

/**
 * With DISPATCH_DEBUG=ai, and always in a build that isn't packaged, a line of what AI search did: what was asked and the
 * searches it tried and kept, with how much each found, but nothing of what the mail found says.
 */
export function aiTrace(text: string, fields?: Fields) {
  if (traced('ai') || !packaged()) write('TRACE', `ai: ${text}`, fields)
}

/**
 * ImapFlow's logger option: false, or with DISPATCH_DEBUG=imap a logger that writes the account's IMAP conversation.
 */
export function imapTrace(account: { id: string }) {
  if (!traced('imap')) return { logger: false as const }
  const line = ({ src, msg, cid, err }: { src?: string; msg?: string; cid?: string; err?: unknown }) =>
    write('TRACE', `imap: ${src === 'c' ? 'C: ' : src === 's' ? 'S: ' : ''}${msg ?? ''}`, { account: account.id, cid, error: err })
  // FETCH answers, which carry what mail says, come at ImapFlow's trace level, which this logger leaves out.
  return { logger: { debug: line, info: line, warn: line, error: line, fatal: line, isLevelEnabled: (level: string) => level !== 'trace' } }
}

/**
 * Options for nodemailer that, with DISPATCH_DEBUG=smtp, write the account's SMTP conversation.
 */
export function smtpTrace(account: { id: string }) {
  if (!traced('smtp')) return {}
  const line = ({ tnx, cid }: { tnx?: string; cid?: string } = {}, message = '', ...args: unknown[]) =>
    write('TRACE', `smtp: ${tnx === 'client' ? 'C: ' : tnx === 'server' ? 'S: ' : ''}${format(message, ...args)}`, { account: account.id, cid })
  // transactionLog logs commands and answers; nodemailer's debug option would log the message itself as well.
  return { transactionLog: true, logger: Object.fromEntries(['trace', 'debug', 'info', 'warn', 'error', 'fatal'].map((level) => [level, line])) }
}
