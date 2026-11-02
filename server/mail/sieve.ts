import { connect as tcp } from 'node:net'
import { connect as tls } from 'node:tls'
import { getSecret } from '../secrets.ts'
import * as log from '../log.ts'
import { isLocal } from './mail.ts'
import { isDown, unreachable } from '../reach.ts'
import { t } from '../words.ts'

/*
 * ManageSieve (RFC 5804): how hosts that filter with Sieve (e.g. Dovecot) accept filter and auto-reply scripts. It runs
 * on the IMAP host at port 4190 and accepts the account's IMAP login. A connection is opened per change and closed after.
 */

const PORT = 4190
const TIMEOUT = 10_000
const RETRY = 3600_000 // how long a host without ManageSieve is assumed to have none
const FRESH = 10 * 60_000 // how long a host's reported capabilities are cached

export type SieveAccount = import('./imap.ts').MailAccount & { sieve?: import('../api/accounts.js').Server }
export type Socket = import('node:net').Socket

const probes: Map<string, { extensions: string[] | null; at: number }> = new Map() // account id → { extensions: string[] | null, at }

/** Where the account's host accepts Sieve scripts: { host, port } (the IMAP host on 4190). */
const serverOf = (account: SieveAccount) => account.sieve ?? { host: (account.imap as import('../api/accounts.js').Server).host, port: PORT }

/**
 * Probes whether the account's host accepts Sieve scripts (password accounts only; Google and Microsoft have their own
 * APIs). Asked at most once an hour. Returns { extensions } (the Sieve extensions supported) or null.
 */
export async function available(account: SieveAccount): Promise<{ extensions: string[] } | null> {
  if (account.kind !== 'password') return null
  const known = probes.get(account.id)
  if (known && known.at > Date.now() - (known.extensions ? FRESH : RETRY)) return known.extensions && { extensions: known.extensions }
  try {
    const extensions = await session(account, async (s) => s.extensions)
    probes.set(account.id, { extensions, at: Date.now() })
    return { extensions }
  } catch (error) {
    // If the host is unreachable we learn nothing about Sieve support, so don't cache a "no".
    if (isDown(account.id) && unreachable(error)) throw error
    probes.set(account.id, { extensions: null, at: Date.now() })
    log.info('sieve: the host takes no Sieve scripts', { account: account.id, host: serverOf(account).host, error })
    return null
  }
}

/** Clears the cached probe result for the account (e.g. when it is re-added). */
export const forget = (accountId: string) => probes.delete(accountId)

/** The scripts on the server: [{ name, active }]. */
export const scripts = (account: SieveAccount) => session(account, (s) => s.list())

/** A script's text, or null if there is none of that name. */
export const script = (account: SieveAccount, name: string) => session(account, (s) => s.get(name))

/**
 * Saves a script and activates it; the server validates it first and refuses with its errors. `build(active)` produces
 * the text from the name of the previously active script, if any.
 */
export const putActive = (account: SieveAccount, name: string, build: (active: string | null) => string) =>
  session(account, async (s) => {
    const active = (await s.list()).find((script) => script.active && script.name !== name)?.name ?? null
    await s.put(name, build(active))
    await s.activate(name)
  })

async function session<T>(account: SieveAccount, work: (s: Session) => Promise<T>): Promise<T> {
  const s = await Session.open(account)
  try {
    return await work(s)
  } finally {
    s.close()
  }
}

/** One ManageSieve connection: sends commands one at a time and reads their responses. */
class Session {
  account: SieveAccount
  buffer: Buffer
  waiting: (() => void) | null
  extensions: string[]
  socket!: Socket
  failed?: Error

  static async open(account: SieveAccount) {
    const { host, port } = serverOf(account)
    const s = new Session(account, await connected(tcp({ host, port })))
    let capabilities = await s.response()
    // Any host other than the local machine must upgrade to TLS before the password is sent.
    if (!isLocal(host)) {
      if (!capabilities.lines.some(([name]) => name.toUpperCase() === 'STARTTLS')) throw new Error(t('{host} offers no TLS for Sieve.', { host }))
      await s.command('STARTTLS')
      s.attach(await connected(tls({ socket: s.socket, servername: host }), 'secureConnect'))
      capabilities = await s.response()
    }
    s.extensions = (capabilities.lines.find(([name]) => name.toUpperCase() === 'SIEVE')?.[1] ?? '').split(/\s+/).filter(Boolean)
    const user = account.username || account.email
    const plain = Buffer.from(`\0${user}\0${getSecret(account.id)}`).toString('base64')
    await s.command(`AUTHENTICATE "PLAIN" ${quote(plain)}`)
    return s
  }

  constructor(account: SieveAccount, socket: Socket) {
    this.account = account
    this.buffer = Buffer.alloc(0)
    this.waiting = null
    this.extensions = []
    this.attach(socket)
  }

  attach(socket: Socket) {
    this.socket?.removeAllListeners('data')
    this.socket = socket
    this.buffer = Buffer.alloc(0)
    socket.setTimeout(TIMEOUT, () => socket.destroy(new Error(t('The Sieve server stopped answering.'))))
    socket.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk])
      this.waiting?.()
    })
    socket.on('error', (error: Error) => (this.failed = error, this.waiting?.()))
    socket.on('close', () => (this.failed ??= new Error(t('The Sieve server closed the connection.')), this.waiting?.()))
  }

  /** The next complete response: the lines before it, how it ends (OK, NO or BYE) and its text. */
  async response() {
    for (;;) {
      const parsed = parseResponse(this.buffer)
      if (parsed) {
        this.buffer = this.buffer.subarray(parsed.length)
        return parsed
      }
      if (this.failed) throw this.failed
      await (new Promise((resolve) => (this.waiting = resolve)) as Promise<void>)
      this.waiting = null
    }
  }

  /** Sends a command with its optional literal; throws the server's message if it refuses. */
  async command(line: string, literal?: string) {
    this.socket.write(literal === undefined ? `${line}\r\n` : `${line} {${Buffer.byteLength(literal)}+}\r\n${literal}\r\n`)
    const answer = await this.response()
    if (answer.status !== 'OK') throw Object.assign(new Error(answer.text || t('The Sieve server answered {status}.', { status: answer.status })), { code: answer.code })
    return answer
  }

  async list() {
    return (await this.command('LISTSCRIPTS')).lines.map(([name, active]) => ({ name, active: active?.toUpperCase() === 'ACTIVE' }))
  }

  async get(name: string) {
    const answer = await this.command(`GETSCRIPT ${quote(name)}`).catch((error: Error & { code?: string | null }) => (error.code === 'NONEXISTENT' ? null : Promise.reject(error)))
    return answer ? (answer.lines[0]?.[0] ?? '') : null
  }

  put = (name: string, text: string) => this.command(`PUTSCRIPT ${quote(name)}`, text)

  activate = (name: string) => this.command(`SETACTIVE ${quote(name)}`)

  close() {
    if (!this.socket.destroyed) this.socket.end('LOGOUT\r\n')
  }
}

function connected<S extends Socket>(socket: S, event = 'connect'): Promise<S> {
  return new Promise((resolve, reject) => {
    socket.setTimeout(TIMEOUT, () => socket.destroy(new Error(t('The Sieve server did not answer.'))))
    socket.once(event, () => (socket.removeAllListeners('error'), resolve(socket)))
    socket.once('error', reject)
  })
}

/** Quotes a string for ManageSieve. */
const quote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`

/**
 * Parses a response from the start of `buffer` once it is complete: lines of strings and atoms ending in OK, NO or BYE,
 * with the optional response code and text. Literals ({n} followed by n bytes) count as strings. Null if incomplete.
 */
export function parseResponse(buffer: Buffer) {
  const lines: string[][] = []
  let at = 0
  for (;;) {
    const words: string[] = []
    for (;;) {
      while (buffer[at] === 0x20) at++
      if (at >= buffer.length) return null
      if (buffer[at] === 0x0d && buffer[at + 1] === 0x0a) {
        at += 2
        break
      }
      if (buffer[at] === 0x0d) return null
      if (buffer[at] === 0x22) {
        // A quoted string; `\\` and `\"` are escapes.
        let text = ''
        let i = at + 1
        for (; i < buffer.length && buffer[i] !== 0x22; i++) {
          if (buffer[i] === 0x5c) i++
          text += String.fromCharCode(buffer[i])
        }
        if (i >= buffer.length) return null
        words.push(Buffer.from(text, 'latin1').toString('utf8'))
        at = i + 1
      } else if (buffer[at] === 0x7b) {
        const head = buffer.subarray(at).toString('latin1').match(/^\{(\d+)\+?\}\r\n/)
        if (!head) return null
        const start = at + head[0].length
        const end = start + Number(head[1])
        if (end > buffer.length) return null
        words.push(buffer.subarray(start, end).toString('utf8'))
        at = end
      } else {
        let i = at
        while (i < buffer.length && buffer[i] !== 0x20 && buffer[i] !== 0x0d) i++
        if (i >= buffer.length) return null
        words.push(buffer.subarray(at, i).toString('latin1'))
        at = i
      }
    }
    const status = words[0]?.toUpperCase()
    if (['OK', 'NO', 'BYE'].includes(status)) {
      // The text is the last string; a parenthesized response code such as (NONEXISTENT) may precede it.
      const last = words.at(-1) ?? ''
      const text = words.length > 1 && !last.startsWith('(') ? last : ''
      const code = words[1]?.startsWith('(') ? words[1].replace(/^\(|\)$/g, '').toUpperCase() : null
      return { lines, status, code, text, length: at }
    }
    lines.push(words)
  }
}
