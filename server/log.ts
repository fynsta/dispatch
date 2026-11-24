import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import { format } from 'node:util'
import { builtFrom } from './build.ts'
import { dataDir, packaged, version } from './platform.ts'

const LIMIT = 5 * 1024 * 1024
let file: string | null = null
let size = 0

export type Fields = Record<string, unknown>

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
    process.stderr.on('error', () => {})
    process.on('uncaughtExceptionMonitor', (error, origin) => write('ERROR', 'uncaught exception', { origin, error }))
    // Handling the rejection stops plain Node from ending the whole server on it (Electron only warns).
    process.on('unhandledRejection', (error) => write('ERROR', 'unhandled rejection', { error }))
  }
  info('Dispatch started', { version: version(), commit: builtFrom(), electron: process.versions.electron, [process.platform]: release(), trace: process.env.DISPATCH_DEBUG })
}

export const logFile = () => file

export type Logger = (text: string, fields?: Fields) => void

export const info: Logger = (text, fields) => write('INFO', text, fields)
export const warn: Logger = (text, fields) => write('WARN', text, fields)
export const error: Logger = (text, fields) => write('ERROR', text, fields)

const failures: Map<string, string | undefined> = new Map()

export function failing(key: string, text: string, fields: Fields) {
  const reason = (fields.error as Error | undefined)?.message
  if (failures.has(key) && failures.get(key) === reason) return
  failures.set(key, reason)
  warn(text, fields)
}

export const recovered = (key: string) => failures.delete(key)

export function workingAgain(key: string, area: string, fields: Fields) {
  if (recovered(key)) info(`${area}: working again`, fields)
}

function write(level: string, text: string, fields: Fields = {}) {
  if (!file) return
  const stacks = Object.values(fields)
    .filter((v) => v instanceof Error && (level === 'ERROR' || isBug(v)))
    .flatMap((e) => e.stack?.split('\n').slice(1) ?? [])
  const pairs = Object.entries(fields).filter(([, v]) => v != null && v !== '')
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
  }
}

const isBug = (e: Error) => e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError

function value(v: unknown) {
  const text = v instanceof Error ? describe(v) : typeof v === 'string' ? v : JSON.stringify(v)
  return /^[^\s"=]+$/.test(text) ? text : JSON.stringify(text)
}

function describe(e: Error & { errors?: Error[]; code?: unknown; responseStatus?: unknown; serverResponseCode?: unknown; responseText?: unknown; response?: unknown }): string {
  const text = e.message || e.errors?.map(describe).join('; ') || e.name
  const details = [e.code, e.responseStatus, e.serverResponseCode, e.responseText ?? e.response].filter((d) => d && !text.includes(String(d)))
  return details.length ? `${text} (${details.join(', ')})` : text
}

const traced = (what: string) => (process.env.DISPATCH_DEBUG ?? '').split(',').some((name) => name.trim() === what)

export function aiTrace(text: string, fields?: Fields) {
  if (traced('ai') || !packaged()) write('TRACE', `ai: ${text}`, fields)
}

export function imapTrace(account: { id: string }) {
  if (!traced('imap')) return { logger: false as const }
  const line = ({ src, msg, cid, err }: { src?: string; msg?: string; cid?: string; err?: unknown }) =>
    write('TRACE', `imap: ${src === 'c' ? 'C: ' : src === 's' ? 'S: ' : ''}${msg ?? ''}`, { account: account.id, cid, error: err })
  // FETCH responses contain mail content and arrive at ImapFlow's trace level.
  return { logger: { debug: line, info: line, warn: line, error: line, fatal: line, isLevelEnabled: (level: string) => level !== 'trace' } }
}

export function smtpTrace(account: { id: string }) {
  if (!traced('smtp')) return {}
  const line = ({ tnx, cid }: { tnx?: string; cid?: string } = {}, message = '', ...args: unknown[]) =>
    write('TRACE', `smtp: ${tnx === 'client' ? 'C: ' : tnx === 'server' ? 'S: ' : ''}${format(message, ...args)}`, { account: account.id, cid })
  // nodemailer's debug option would log the message body too.
  return { transactionLog: true, logger: Object.fromEntries(['trace', 'debug', 'info', 'warn', 'error', 'fatal'].map((level) => [level, line])) }
}
