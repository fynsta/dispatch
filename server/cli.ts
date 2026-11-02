#!/usr/bin/env node
// The `dispatch` command line, for terminals and scripts: it asks the running Dispatch's server the routes the window and
// Shortcuts use, so there is nothing here the app doesn't already do. Plain Node, no dependencies; types are only
// imported, which Node strips as it does for the server (tsconfig.json).
//
// It finds the server in cli.json in the app's data folder, which the app writes while it runs (desktop/connections.ts),
// or in DISPATCH_URL and DISPATCH_TOKEN, which also reach a Dispatch server of its own (standalone.ts). DISPATCH_DATA
// names another data folder. Where Node can't run it, the app does: `Dispatch --cli …` (main.ts, desktop/cli.ts).
// Of the server's modules it imports only shortcuts.ts, which imports none, as the two run outside the app's asar
// (package.json's asarUnpack).
// Exit codes: 0 done, 1 the server refused or nothing was found, 2 misused, 3 Dispatch not reachable.
import { randomUUID } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { accountNamed } from './shortcuts.ts'

type Routes = import('./api/routes.js').All
type Name = keyof Routes & string
type Occurrence = import('./api/calendar.js').Occurrence
type Message = import('./api/mail.js').Message
type ShortcutsMessage = import('./api/desktop.js').ShortcutsMessage

/** Where a run reads its arguments and answers: the terminal's, or a test's. */
export type Terminal = { out: (text: string) => void; err: (text: string) => void; stdin: () => Promise<string>; env: Record<string, string | undefined>; now?: () => Date; columns?: number }

class Usage extends Error {}
/** The server could not be reached, or did not take the token. */
class Unreachable extends Error {}
class Refused extends Error {}

const USAGE = `Usage: dispatch <command> [options]

  unread [--account <name>] [--json]       how many messages are unread, and the newest
  search <query> [--account <name>] [--limit <n>] [--json]
                                           the inboxes, as Dispatch's search finds; in:anywhere for all mail
  show <id> [--json]                       a message as plain text; <id> is what search prints
  send --to <address> --subject <text> [--cc <address>] [--bcc <address>] [--account <name>]
       [--body <text> | text on stdin] [--attach <file>]... [--now]
                                           goes after the undo delay, or at once with --now
  task add <title> [--due <date>] [--json] due: 2026-12-24, 2026-12-24T09:30, today or tomorrow
  agenda [--days <n>] [--json]             today's events, or the next n days'

DISPATCH_URL and DISPATCH_TOKEN reach a Dispatch server of its own.`

/** The data folder the app keeps its files in, as Electron's userData names it for Dispatch. */
function dataFolder(env: Terminal['env']) {
  if (env.DISPATCH_DATA) return env.DISPATCH_DATA
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Dispatch')
  if (process.platform === 'win32') return join(env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Dispatch')
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Dispatch')
}

function connection(env: Terminal['env']) {
  if (env.DISPATCH_URL || env.DISPATCH_TOKEN) {
    if (!env.DISPATCH_URL || !env.DISPATCH_TOKEN) throw new Usage('DISPATCH_URL and DISPATCH_TOKEN go together.')
    return { url: env.DISPATCH_URL, token: env.DISPATCH_TOKEN }
  }
  try {
    const { url, token } = JSON.parse(readFileSync(join(dataFolder(env), 'cli.json'), 'utf8'))
    if (typeof url === 'string' && typeof token === 'string') return { url, token }
  } catch {}
  throw new Unreachable("Dispatch isn't running. Open it, or set DISPATCH_URL and DISPATCH_TOKEN for a server of its own.")
}

/** Calls a route as the window does: `name` as the API lists it, with its query or its body. */
function caller(env: Terminal['env']) {
  const { url, token } = connection(env)
  return async <N extends Name>(name: N, input: (Routes[N] extends { body: infer B } ? B : Routes[N] extends { query: infer Q } ? Q : never) | undefined = undefined, signal?: AbortSignal): Promise<Routes[N]['answer']> => {
    const [method, path] = name.split(' ')
    const address = new URL(path, url)
    const get = method === 'GET'
    if (get) for (const [key, value] of Object.entries(input ?? {})) if (value !== undefined) address.searchParams.set(key, String(value))
    let response: Response
    try {
      response = await fetch(address, { method, headers: { 'x-dispatch-token': token, ...(!get && { 'content-type': 'application/json' }) }, body: get || input === undefined ? undefined : JSON.stringify(input), signal })
    } catch (error) {
      if ((error as Error).name === 'AbortError') throw error
      throw new Unreachable(`Dispatch didn't answer at ${new URL(url).origin}. Open it, or check DISPATCH_URL.`)
    }
    const body = await response.json().catch(() => null)
    if (response.status === 401) throw new Unreachable('Dispatch did not take the token: it may have been restarted. Open it again, or check DISPATCH_TOKEN.')
    if (!response.ok) throw new Refused(body?.error ?? `Dispatch answered ${response.status}.`)
    return body
  }
}
type Call = ReturnType<typeof caller>

type Options = { flags: Map<string, string[]>; rest: string[] }

/** Arguments split into `--name value` options, which may repeat, `--now` and `--json` taking none, and the rest. */
export function parse(args: string[]): Options {
  const switches = new Set(['json', 'now', 'help'])
  const flags = new Map<string, string[]>()
  const rest: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] === '-h' ? '--help' : args[i]
    const given = /^--([a-z]+)(?:=(.*))?$/s.exec(arg)
    if (!given) {
      rest.push(arg)
      continue
    }
    const [, name, inline] = given
    let value = inline
    if (switches.has(name)) value ??= 'true'
    else if (value === undefined) {
      if (i + 1 >= args.length) throw new Usage(`--${name} needs a value.`)
      value = args[++i]
    }
    flags.set(name, [...(flags.get(name) ?? []), value])
  }
  return { flags, rest }
}

const one = ({ flags }: Options, name: string) => flags.get(name)?.at(-1)
const number = (options: Options, name: string, fallback: number) => {
  const given = one(options, name)
  if (given === undefined) return fallback
  if (!/^\d+$/.test(given) || Number(given) < 1) throw new Usage(`--${name} is a number, 1 or more.`)
  return Number(given)
}
/** Addresses given as several options or one, split at commas and spaces. */
const addresses = (options: Options, name: string) => (options.flags.get(name) ?? []).flatMap((v) => v.split(/[,;]/)).map((a) => a.trim()).filter(Boolean)

const pad = (text: string, width: number) => (text.length > width ? `${text.slice(0, width - 1)}…` : text.padEnd(width))
const clock = (date: Date) => date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const dayName = (date: Date) => date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/**
 * Messages as lines: unread, date, sender, subject and the ID `show` takes, last, so that the subject gets what the
 * terminal's width leaves; piped, where there is no width, the subject is whole.
 */
function lines(messages: ShortcutsMessage[], { out, now, columns }: Terminal) {
  const today = dateKey(now?.() ?? new Date())
  for (const m of messages) {
    const date = new Date(m.date)
    const when = dateKey(date) === today ? clock(date) : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    const subject = m.subject || '(no subject)'
    const room = columns ? Math.max(columns - 36 - m.id.length, 12) : subject.length
    out(`${m.unread ? '●' : ' '} ${pad(when, 6)}  ${pad(m.from, 22)}  ${pad(subject, room)}  ${m.id}\n`)
  }
}

async function unread(call: Call, options: Options, terminal: Terminal) {
  const account = one(options, 'account')
  const [{ unread }, { messages }] = await Promise.all([call('GET /api/shortcuts/unread', { account }), call('GET /api/shortcuts/find', { q: 'is:unread', account, limit: '10' })])
  if (one(options, 'json')) return terminal.out(`${JSON.stringify({ unread, messages }, null, 2)}\n`)
  terminal.out(`${unread} unread\n`)
  lines(messages, terminal)
}

/** Exits 1 where it finds nothing, as grep does, so a script can ask `if dispatch search …`. */
async function search(call: Call, options: Options, terminal: Terminal) {
  const q = options.rest.slice(1).join(' ').trim()
  if (!q) throw new Usage('Say what to search for: dispatch search <query>.')
  const { messages } = await call('GET /api/shortcuts/find', { q, account: one(options, 'account'), limit: String(number(options, 'limit', 20)) })
  if (one(options, 'json')) terminal.out(`${JSON.stringify(messages, null, 2)}\n`)
  else lines(messages, terminal)
  return messages.length ? 0 : 1
}

/** An ID as /api/message wants it: the account, the folder, which may hold colons, and the UID. */
function idOf(id: string) {
  const [, account, folder, uid] = /^([^:]+):(.+):(\d+)$/.exec(id) ?? []
  if (!uid) throw new Usage("That is not a message ID. Take one from the output of 'dispatch search'.")
  return { account, folder, uid }
}

const person = (p: { name?: string; address?: string }) => (p.name && p.address ? `${p.name} <${p.address}>` : (p.address ?? p.name ?? ''))

async function show(call: Call, options: Options, { out }: Terminal) {
  const id = options.rest[1]
  if (!id) throw new Usage('Say which message: dispatch show <id>.')
  // Peeking leaves it unread: a script reading mail shouldn't mark it read.
  const message: Message = await call('GET /api/message', { ...idOf(id), peek: '1' })
  if (one(options, 'json')) return out(`${JSON.stringify({ ...message, html: undefined }, null, 2)}\n`)
  const header = [['From', person(message.from)], ['To', message.to.map(person).join(', ')], ['Cc', message.cc.map(person).join(', ')], ['Date', new Date(message.date).toString()], ['Subject', message.subject]]
  for (const [name, value] of header) if (value) out(`${name}: ${value}\n`)
  out(`\n${message.text.trim()}\n`)
  if (message.attachments.length) out(`\nAttachments: ${message.attachments.map((a) => a.filename).join(', ')}\n`)
}

const TYPES: Record<string, string> = { pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', html: 'text/html', json: 'application/json', zip: 'application/zip', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', ics: 'text/calendar' }

async function send(call: Call, options: Options, { out, err, stdin }: Terminal) {
  const to = addresses(options, 'to')
  const subject = one(options, 'subject')
  if (!to.length || subject === undefined) throw new Usage('A message needs --to and --subject.')
  const text = one(options, 'body') ?? (await stdin())
  if (!text.trim()) throw new Usage('Give the text with --body, or on stdin.')
  const attachments = (options.flags.get('attach') ?? []).map((path) => {
    let content: Buffer
    try {
      content = readFileSync(path)
    } catch {
      throw new Usage(`Can't read ${path}.`)
    }
    return { filename: basename(path), contentType: TYPES[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream', content: content.toString('base64'), size: content.length }
  })
  const accounts = await call('GET /api/accounts')
  const named = one(options, 'account')
  const account = named ? accountNamed(accounts, named) : accounts[0]
  if (!account) throw new Refused(named ? `Dispatch has no account named ${named}.` : 'Dispatch has no account to send from.')
  const draft = { accountId: account.id, to: to.join(', '), cc: addresses(options, 'cc').join(', '), bcc: addresses(options, 'bcc').join(', '), subject, text, attachments }
  if (one(options, 'now')) return report(await call('POST /api/send', draft), out, err, one(options, 'json'))
  // The server holds it for Undo's seconds, as for the window's sends, and goes on if this ends: Ctrl-C takes it back.
  const seconds = (await call('GET /api/settings')).undoSend ?? 5
  const id = randomUUID()
  const waiting = new AbortController()
  const takeBack = () => call('POST /api/unschedule', { id }).then(() => err('Sending undone.\n'), () => err('It has gone already.\n'))
  const onInterrupt = () => (waiting.abort(), void takeBack().then(() => process.exit(130)))
  if (seconds) err(`Sending in ${seconds} s. Ctrl-C takes it back.\n`)
  process.once('SIGINT', onInterrupt)
  try {
    report(await call('POST /api/send', { ...draft, id, after: seconds * 1000 }, waiting.signal), out, err, one(options, 'json'))
  } catch (error) {
    // Ctrl-C ended the wait: takeBack has the say.
    if ((error as Error).name !== 'AbortError') throw error
  } finally {
    process.off('SIGINT', onInterrupt)
  }
}

function report(sent: { messageId?: string; warning?: string; queued?: boolean }, out: Terminal['out'], err: Terminal['err'], json?: string) {
  if (json) return out(`${JSON.stringify(sent, null, 2)}\n`)
  if (sent.warning) err(`${sent.warning}\n`)
  out(sent.queued ? 'Not sent yet: its account can’t be reached. It goes once it can.\n' : 'Sent.\n')
}

/** A due day or time as the API holds it: a day, 'YYYY-MM-DD', or a moment, in ISO as UTC. */
export function dueOf(text: string, now: Date) {
  const day = (days: number) => dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days))
  if (text === 'today') return day(0)
  if (text === 'tomorrow') return day(1)
  if (/^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text))) return text
  const moment = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})$/.exec(text)
  if (moment && !Number.isNaN(Date.parse(`${moment[1]}T${moment[2]}`))) return new Date(`${moment[1]}T${moment[2]}`).toISOString()
  throw new Usage('--due is a day such as 2026-12-24, with a time 2026-12-24T09:30, or today or tomorrow.')
}

async function task(call: Call, options: Options, { out, now }: Terminal) {
  if (options.rest[1] !== 'add') throw new Usage('Tasks: dispatch task add <title> [--due <date>].')
  const title = options.rest.slice(2).join(' ').trim()
  if (!title) throw new Usage('Give the task a title: dispatch task add "Call Anna".')
  const due = one(options, 'due')
  const made = await call('POST /api/tasks', { title, ...(due && { due: dueOf(due, now?.() ?? new Date()) }) })
  out(one(options, 'json') ? `${JSON.stringify(made, null, 2)}\n` : `Added: ${made.title}${made.due ? ` (due ${made.due.slice(0, 10)})` : ''}\n`)
}

async function agenda(call: Call, options: Options, { out, now }: Terminal) {
  const days = number(options, 'days', 1)
  const today = now?.() ?? new Date()
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const to = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
  const events: Occurrence[] = (await call('GET /api/occurrences', { from: from.toISOString(), to: to.toISOString() })).sort((a, b) => a.start.localeCompare(b.start))
  if (one(options, 'json')) return out(`${JSON.stringify(events, null, 2)}\n`)
  let last = ''
  for (let day = 0; day < days; day++) {
    const start = new Date(from.getFullYear(), from.getMonth(), from.getDate() + day)
    const key = dateKey(start)
    // An all-day event's end is the day after its last.
    const shown = events.filter((e) => (e.allDay ? e.start.slice(0, 10) <= key && key < e.end.slice(0, 10) : dateKey(new Date(e.start)) === key))
    if (days > 1 && key !== last) out(`${day ? '\n' : ''}${dayName(start)}\n`)
    last = key
    if (!shown.length) out(days === 1 ? 'Nothing today.\n' : '  Nothing\n')
    for (const e of shown) out(`  ${e.allDay ? 'all day    ' : `${clock(new Date(e.start))}–${clock(new Date(e.end))}`}  ${e.summary || '(no title)'}${e.location ? `  · ${e.location}` : ''}\n`)
  }
}

/** Each command, and the options it takes; another is a mistake, such as --sbject, rather than left out unseen. */
const COMMANDS: Record<string, [(call: Call, options: Options, terminal: Terminal) => Promise<number | void>, string[]]> = {
  unread: [unread, ['account', 'json']],
  search: [search, ['account', 'limit', 'json']],
  show: [show, ['json']],
  send: [send, ['to', 'cc', 'bcc', 'subject', 'body', 'attach', 'account', 'now', 'json']],
  task: [task, ['due', 'json']],
  agenda: [agenda, ['days', 'json']],
}

/** Runs `args`, which are what follows `dispatch`, and answers the exit code. */
export async function run(args: string[], terminal: Terminal): Promise<number> {
  try {
    const options = parse(args)
    const [name] = options.rest
    if (!name || options.flags.has('help') || name === 'help') {
      const asked = name || options.flags.has('help')
      ;(asked ? terminal.out : terminal.err)(`${USAGE}\n`)
      return asked ? 0 : 2
    }
    if (!Object.hasOwn(COMMANDS, name)) throw new Usage(`There is no command ${name}. dispatch --help lists them.`)
    const [command, takes] = COMMANDS[name]
    const unknown = [...options.flags.keys()].find((flag) => !takes.includes(flag))
    if (unknown) throw new Usage(`${name} takes no --${unknown}.`)
    return (await command(caller(terminal.env), options, terminal)) ?? 0
  } catch (error) {
    terminal.err(`dispatch: ${(error as Error).message}\n`)
    return error instanceof Usage ? 2 : error instanceof Unreachable ? 3 : 1
  }
}

/** Runs `args` in this process's terminal: as Node runs this file, or as the app runs it for `Dispatch --cli`. */
export async function inTerminal(args: string[]) {
  const stdin = async () => {
    if (process.stdin.isTTY) return ''
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    return Buffer.concat(chunks).toString('utf8')
  }
  // A reader that stops early, as `head` does, is no error.
  process.stdout.on('error', (error: NodeJS.ErrnoException) => error.code === 'EPIPE' && process.exit(0))
  const columns = process.stdout.isTTY ? process.stdout.columns : undefined
  return run(args, { out: (text) => void process.stdout.write(text), err: (text) => void process.stderr.write(text), stdin, env: process.env, columns })
}

// Run as a command, which may be a link to this file: not when a test or the app imports it, whose argv[1] may be no file.
const self = () => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
}
if (process.argv[1] && self()) process.exitCode = await inTerminal(process.argv.slice(2))
