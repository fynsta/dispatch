import { ImapFlow } from 'imapflow'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nodemailer from 'nodemailer'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as build from './build.ts'
import * as log from './log.ts'
import { platform } from '../test/platform.ts'
import { standIn } from '../test/stand-in.ts'

vi.mock('./build.ts', { spy: true })

const dir = mkdtempSync(join(tmpdir(), 'dispatch-log-'))
const file = join(dir, 'dispatch.log')
const account = { id: 'acc-1', imap: { host: 'imap.example.com' } }
platform.version = '1.2.3'

/** The log's lines, without their time. */
const lines = () => (existsSync(file) ? readFileSync(file, 'utf8') : '').split('\n').filter(Boolean).map((line) => line.replace(/^\S+ /, ''))

/** Opens an empty log. */
function fresh() {
  writeFileSync(file, '')
  log.openLog(dir)
}

beforeEach(() => {
  standIn(build, { builtFrom: () => null })
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
})

afterEach(() => {
  vi.restoreAllMocks()
  delete process.env.DISPATCH_DEBUG
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('the log', () => {
  it('writes nothing before it is opened', () => {
    log.warn('too early')
    expect(existsSync(file)).toBe(false)
    log.openLog(dir)
    expect(readFileSync(file, 'utf8')).not.toContain('too early')
  })

  it('starts with the version Dispatch is', () => {
    fresh()
    // Electron's version is missing only here, outside Electron.
    expect(lines()[0]).toMatch(/^INFO  Dispatch started version=1\.2\.3 (electron=\S+ )?(darwin|win32|linux)=\S+$/)
  })

  it('says which commit the build was made from, where it knows', () => {
    vi.mocked(build.builtFrom).mockReturnValueOnce('3d3e8e5+changes')
    fresh()
    expect(lines()[0]).toMatch(/^INFO  Dispatch started version=1\.2\.3 commit=3d3e8e5\+changes /)
  })

  it('writes the level, the text and the fields, quoting values with spaces and leaving out empty ones', () => {
    fresh()
    log.info('watcher: new mail', { account: 'acc-1', arrived: 2, folder: 'Sent Items', none: undefined, empty: '', zero: 0 })
    expect(lines().at(-1)).toBe('INFO  watcher: new mail account=acc-1 arrived=2 folder="Sent Items" zero=0')
  })

  it('goes to the terminal too', () => {
    fresh()
    log.warn('shown')
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringMatching(/WARN  shown\n$/))
  })

  it('says what the server answered, as ImapFlow and nodemailer put it', () => {
    fresh()
    const imap = Object.assign(new Error('Command failed'), { responseStatus: 'NO', serverResponseCode: 'AUTHENTICATIONFAILED', responseText: 'Invalid credentials' })
    const smtp = Object.assign(new Error('Invalid login: 535 5.7.8 Bad credentials'), { code: 'EAUTH', response: '535 5.7.8 Bad credentials', responseCode: 535 })
    log.warn('failed', { imap, smtp })
    expect(lines().at(-1)).toBe(
      'WARN  failed imap="Command failed (NO, AUTHENTICATIONFAILED, Invalid credentials)" smtp="Invalid login: 535 5.7.8 Bad credentials (EAUTH)"',
    )
  })

  it('names every address a refused connection tried', () => {
    fresh()
    const refused = (address) => Object.assign(new Error(`connect ECONNREFUSED ${address}`), { code: 'ECONNREFUSED' })
    log.warn('failed', { error: new AggregateError([refused('::1:993'), refused('127.0.0.1:993')]) })
    expect(lines().at(-1)).toBe('WARN  failed error="connect ECONNREFUSED ::1:993; connect ECONNREFUSED 127.0.0.1:993"')
  })

  it('adds the stack to ERROR lines and to bugs, not to other warnings', () => {
    fresh()
    log.warn('refused', { error: new Error('The server would not move the messages.') })
    expect(lines()).toHaveLength(2)
    log.warn('bug', { error: new TypeError("Cannot read properties of undefined (reading 'uid')") })
    const [, , bug, ...stack] = lines()
    expect(bug).toBe(`WARN  bug error="Cannot read properties of undefined (reading 'uid')"`)
    expect(stack.length).toBeGreaterThan(0)
    expect(stack.every((line) => /^\s+at /.test(line))).toBe(true)
    fresh()
    log.error('lost', { error: new Error('Disk full') })
    expect(lines()[1]).toBe('ERROR lost error="Disk full"')
    expect(lines()[2]).toMatch(/^\s+at /)
  })

  it('logs a failure that repeats once, again when it changes, and again after it recovered', () => {
    fresh()
    const refused = () => new Error('connect ECONNREFUSED 127.0.0.1:993')
    log.failing('unread acc-1', 'unread: failed', { account: 'acc-1', error: refused() })
    log.failing('unread acc-1', 'unread: failed', { account: 'acc-1', error: refused() })
    log.failing('unread acc-2', 'unread: failed', { account: 'acc-2', error: refused() })
    log.failing('unread acc-1', 'unread: failed', { account: 'acc-1', error: new Error('Command failed') })
    expect(log.recovered('unread acc-1')).toBe(true)
    expect(log.recovered('unread acc-1')).toBe(false)
    log.failing('unread acc-1', 'unread: failed', { account: 'acc-1', error: refused() })
    expect(lines().slice(1)).toEqual([
      'WARN  unread: failed account=acc-1 error="connect ECONNREFUSED 127.0.0.1:993"',
      'WARN  unread: failed account=acc-2 error="connect ECONNREFUSED 127.0.0.1:993"',
      'WARN  unread: failed account=acc-1 error="Command failed"',
      'WARN  unread: failed account=acc-1 error="connect ECONNREFUSED 127.0.0.1:993"',
    ])
  })

  it('writes an uncaught exception before the process ends on it', () => {
    fresh()
    process.emit('uncaughtExceptionMonitor', new Error('boom'), 'uncaughtException')
    expect(lines()[1]).toBe('ERROR uncaught exception origin=uncaughtException error=boom')
    expect(lines()[2]).toMatch(/^\s+at /)
  })

  it('writes a promise rejected with nobody to hear it, and goes on, as a server of its own in plain Node would not', () => {
    const own = mkdtempSync(join(tmpdir(), 'dispatch-log-'))
    const at = (path) => JSON.stringify(new URL(path, import.meta.url).href)
    const script = `
      import { setPlatform } from ${at('./platform.ts')}
      import { openLog } from ${at('./log.ts')}
      setPlatform({ dataDir: ${JSON.stringify(own)}, version: '1.2.3', packaged: false })
      openLog(${JSON.stringify(own)})
      Promise.reject(new Error('lost'))
      setTimeout(() => console.log('still here'), 50)
    `
    const ran = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
    try {
      expect(ran.stdout).toContain('still here')
      expect(ran.status).toBe(0)
      expect(readFileSync(join(own, 'dispatch.log'), 'utf8')).toMatch(/ERROR unhandled rejection error=lost\n\s+at /)
    } finally {
      rmSync(own, { recursive: true, force: true })
    }
  })

  it('starts again past 5 MB and keeps the last one as dispatch.old.log', () => {
    fresh()
    const big = 'x'.repeat(3 * 1024 * 1024)
    log.info('first', { big })
    log.info('second', { big })
    expect(lines().map((line) => line.slice(0, 12))).toEqual(['INFO  second'])
    expect(readFileSync(join(dir, 'dispatch.old.log'), 'utf8')).toContain('INFO  first')
  })
})

describe('the IMAP trace', () => {
  it('leaves ImapFlow without a logger unless DISPATCH_DEBUG names imap', () => {
    expect(log.imapTrace(account)).toEqual({ logger: false })
    process.env.DISPATCH_DEBUG = 'smtp'
    expect(log.imapTrace(account)).toEqual({ logger: false })
  })

  it('writes what the client and the server say, but not the FETCH answers that carry the mail', () => {
    fresh()
    process.env.DISPATCH_DEBUG = 'smtp, imap'
    const client = new ImapFlow({ host: 'imap.example.com', port: 993, auth: { user: 'me', pass: 'p' }, ...log.imapTrace(account) })
    client.log.info({ msg: 'Established secure TCP connection', cid: 'c1' })
    client.log.debug({ src: 'c', msg: '1 LOGIN "me" "(* value hidden *)"', cid: 'c1' })
    client.log.debug({ src: 's', msg: '1 OK Logged in', cid: 'c1' })
    client.log.trace({ src: 's', msg: '* 1 FETCH (BODY[TEXT] "Private plans")', cid: 'c1' })
    expect(client.isLogLevelEnabled('trace')).toBe(false)
    expect(lines().slice(1)).toEqual([
      'TRACE imap: Established secure TCP connection account=acc-1 cid=c1',
      'TRACE imap: C: 1 LOGIN "me" "(* value hidden *)" account=acc-1 cid=c1',
      'TRACE imap: S: 1 OK Logged in account=acc-1 cid=c1',
    ])
  })
})

describe('the AI search trace', () => {
  afterEach(() => (platform.packaged = false))

  it('writes what was asked and searched in a build that is not packaged', () => {
    fresh()
    log.aiTrace('tried', { query: 'flight "San Francisco"', messages: 2, events: 0 })
    expect(lines().slice(1)).toEqual(['TRACE ai: tried query="flight \\"San Francisco\\"" messages=2 events=0'])
  })

  it('writes nothing in a packaged build unless DISPATCH_DEBUG names ai', () => {
    fresh()
    platform.packaged = true
    log.aiTrace('asked', { question: 'When is my flight?' })
    process.env.DISPATCH_DEBUG = 'imap,ai'
    log.aiTrace('kept', { searches: ['flight SFO'] })
    expect(lines().slice(1)).toEqual(['TRACE ai: kept searches="[\\"flight SFO\\"]"'])
  })
})

describe('the SMTP trace', () => {
  let server

  // Just enough of an SMTP server to take one message.
  beforeEach(async () => {
    server = createServer((socket) => {
      let buffer = ''
      let data = false
      socket.write('220 test.local ESMTP\r\n')
      socket.on('data', (chunk) => {
        buffer += chunk
        for (let end; (end = buffer.indexOf('\r\n')) >= 0; ) {
          const line = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          if (data) {
            data = line !== '.'
            if (!data) socket.write('250 Queued\r\n')
          } else if (/^EHLO/i.test(line)) socket.write('250-test.local\r\n250 AUTH PLAIN\r\n')
          else if (/^AUTH/i.test(line)) socket.write('235 Accepted\r\n')
          else if (/^DATA/i.test(line)) {
            data = true
            socket.write('354 Go ahead\r\n')
          } else if (/^QUIT/i.test(line)) socket.end('221 Bye\r\n')
          else socket.write('250 OK\r\n')
        }
      })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  })

  afterEach(() => new Promise((resolve) => server.close(resolve)))

  const send = () =>
    nodemailer
      .createTransport({ host: '127.0.0.1', port: server.address().port, ignoreTLS: true, auth: { user: 'me', pass: 'hunter2-secret' }, ...log.smtpTrace(account) })
      .sendMail({ envelope: { from: 'me@example.com', to: ['anna@example.com'] }, raw: 'Subject: Private plans\r\n\r\nThe body nobody may log.\r\n' })

  it('writes nothing unless DISPATCH_DEBUG names smtp', async () => {
    fresh()
    expect(log.smtpTrace(account)).toEqual({})
    await send()
    expect(lines()).toHaveLength(1)
  })

  it('writes the conversation, without the password or the message', async () => {
    fresh()
    process.env.DISPATCH_DEBUG = 'smtp'
    await send()
    const text = lines().join('\n')
    expect(text).toContain('TRACE smtp: C: MAIL FROM:<me@example.com> account=acc-1')
    expect(text).toContain('TRACE smtp: S: 250 Queued account=acc-1')
    // An answer of several lines goes on indented under its entry.
    expect(text).toContain('TRACE smtp: S: 250-test.local\n    250 AUTH PLAIN account=acc-1')
    expect(text).toContain(`TRACE smtp: C: AUTH PLAIN ${Buffer.from('\0me\0/* secret */').toString('base64')} account=acc-1`)
    expect(text).not.toContain(Buffer.from('\0me\0hunter2-secret').toString('base64'))
    expect(text).not.toContain('hunter2-secret')
    expect(text).not.toContain('Private plans')
    expect(text).not.toContain('The body nobody may log')
  })
})
