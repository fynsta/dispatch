import { connect as tcp } from 'node:net'
import { connect as tls } from 'node:tls'
import { getSecret } from '../secrets.js'
import * as log from '../log.js'
import { isLocal } from './mail.js'
import { isDown, unreachable } from '../reach.js'
import { t } from '../words.js'

/*
 * ManageSieve (RFC 5804), through which hosts that filter mail with Sieve, as Dovecot's do, take scripts of filters and
 * auto-replies. It listens on the IMAP host, on port 4190, and takes the account's IMAP login. A connection is opened for
 * each change and closed after it.
 */

const PORT = 4190
const TIMEOUT = 10_000
const RETRY = 3600_000 // how long a host without ManageSieve is taken to have none
const FRESH = 10 * 60_000 // how long what a host with it can do is kept

const probes = new Map() // account id → { extensions: string[] | null, at }

/** Where the account's host takes Sieve scripts, if it does: { host, port }, or the IMAP host on 4190. */
const serverOf = (account) => account.sieve ?? { host: account.imap.host, port: PORT }

/**
 * Whether the account's host takes Sieve scripts; a password account's host only, as Google and Microsoft have APIs of
 * their own. Asked once an hour at most: { extensions } of Sieve it knows, or null.
 */
export async function available(account) {
  if (account.kind !== 'password') return null
  const known = probes.get(account.id)
  if (known && known.at > Date.now() - (known.extensions ? FRESH : RETRY)) return known.extensions && { extensions: known.extensions }
  try {
    const extensions = await session(account, async (s) => s.extensions)
    probes.set(account.id, { extensions, at: Date.now() })
    return { extensions }
  } catch (error) {
    // While the account can't be reached at all, its host isn't one without Sieve: asked later, it may well have it.
    if (isDown(account.id) && unreachable(error)) throw error
    probes.set(account.id, { extensions: null, at: Date.now() })
    log.info('sieve: the host takes no Sieve scripts', { account: account.id, host: serverOf(account).host, error })
    return null
  }
}

/** Forgets what was found of the account's host, as when it is added again. */
export const forget = (accountId) => probes.delete(accountId)

/** The scripts on the server: [{ name, active }]. */
export const scripts = (account) => session(account, (s) => s.list())

/** A script's text, or null if there is none of that name. */
export const script = (account, name) => session(account, (s) => s.get(name))

/**
 * Saves a script and makes it the active one; the server checks it first and refuses it with its errors.
 * `build(active)` makes the text from the name of the script active before, if another one is.
 */
export const putActive = (account, name, build) =>
  session(account, async (s) => {
    const active = (await s.list()).find((script) => script.active && script.name !== name)?.name ?? null
    await s.put(name, build(active))
    await s.activate(name)
  })

async function session(account, work) {
  const s = await Session.open(account)
  try {
    return await work(s)
  } finally {
    s.close()
  }
}

/** One connection: the commands it sends one at a time, and the responses it reads. */
class Session {
  static async open(account) {
    const { host, port } = serverOf(account)
    const s = new Session(account, await connected(tcp({ host, port })))
    let capabilities = await s.response()
    // Any host but this Mac must upgrade to TLS before the password goes.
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

  constructor(account, socket) {
    this.account = account
    this.buffer = Buffer.alloc(0)
    /** @type {(() => void) | null} */
    this.waiting = null
    /** @type {string[]} */
    this.extensions = []
    this.attach(socket)
  }

  attach(socket) {
    this.socket?.removeAllListeners('data')
    this.socket = socket
    this.buffer = Buffer.alloc(0)
    socket.setTimeout(TIMEOUT, () => socket.destroy(new Error(t('The Sieve server stopped answering.'))))
    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk])
      this.waiting?.()
    })
    socket.on('error', (error) => (this.failed = error, this.waiting?.()))
    socket.on('close', () => (this.failed ??= new Error(t('The Sieve server closed the connection.')), this.waiting?.()))
  }

  /** The next whole response: the lines before it and how it ends, OK, NO or BYE, with its text. */
  async response() {
    for (;;) {
      const parsed = parseResponse(this.buffer)
      if (parsed) {
        this.buffer = this.buffer.subarray(parsed.length)
        return parsed
      }
      if (this.failed) throw this.failed
      await /** @type {Promise<void>} */ (new Promise((resolve) => (this.waiting = resolve)))
      this.waiting = null
    }
  }

  /** Sends a command and its literal, if any; fails with what the server says if it refuses. */
  async command(line, literal) {
    this.socket.write(literal === undefined ? `${line}\r\n` : `${line} {${Buffer.byteLength(literal)}+}\r\n${literal}\r\n`)
    const answer = await this.response()
    if (answer.status !== 'OK') throw Object.assign(new Error(answer.text || t('The Sieve server answered {status}.', { status: answer.status })), { code: answer.code })
    return answer
  }

  async list() {
    return (await this.command('LISTSCRIPTS')).lines.map(([name, active]) => ({ name, active: active?.toUpperCase() === 'ACTIVE' }))
  }

  async get(name) {
    const answer = await this.command(`GETSCRIPT ${quote(name)}`).catch((error) => (error.code === 'NONEXISTENT' ? null : Promise.reject(error)))
    return answer ? (answer.lines[0]?.[0] ?? '') : null
  }

  put = (name, text) => this.command(`PUTSCRIPT ${quote(name)}`, text)

  activate = (name) => this.command(`SETACTIVE ${quote(name)}`)

  close() {
    if (!this.socket.destroyed) this.socket.end('LOGOUT\r\n')
  }
}

function connected(socket, event = 'connect') {
  return new Promise((resolve, reject) => {
    socket.setTimeout(TIMEOUT, () => socket.destroy(new Error(t('The Sieve server did not answer.'))))
    socket.once(event, () => (socket.removeAllListeners('error'), resolve(socket)))
    socket.once('error', reject)
  })
}

/** A string as ManageSieve quotes it. */
const quote = (text) => `"${text.replace(/[\\"]/g, '\\$&')}"`

/**
 * A response at the start of `buffer`, once all of it is there: lines of strings and atoms, the last of which is OK, NO or BYE,
 * with its response code, if any, and text. Literals ({n} and n bytes) are strings too. Returns null for an incomplete one.
 */
export function parseResponse(buffer) {
  const lines = []
  let at = 0
  for (;;) {
    const words = []
    for (;;) {
      while (buffer[at] === 0x20) at++
      if (at >= buffer.length) return null
      if (buffer[at] === 0x0d && buffer[at + 1] === 0x0a) {
        at += 2
        break
      }
      if (buffer[at] === 0x0d) return null
      if (buffer[at] === 0x22) {
        // A quoted string, with \\ and \" escaped.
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
      // The text is the last string; a response code in parentheses may come before it, as (NONEXISTENT).
      const text = words.length > 1 && !words.at(-1).startsWith('(') ? words.at(-1) : ''
      const code = words[1]?.startsWith('(') ? words[1].replace(/^\(|\)$/g, '').toUpperCase() : null
      return { lines, status, code, text, length: at }
    }
    lines.push(words)
  }
}
