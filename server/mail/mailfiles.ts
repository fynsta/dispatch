import { simpleParser } from 'mailparser'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { archiveKind, archiveMessages } from './archives.ts'
import { crlf, headerIn, withoutHeaders } from '../text/mime.ts'
import { messageFileName } from '../text/filenames.ts'
import { t } from '../text/words.ts'

const NL = 10

export type FileMessage = { raw: Buffer; messageId: string | null; seen: boolean; flagged: boolean; deleted?: boolean; date?: Date; folders?: string[] }

export async function emlName(source: Buffer) {
  const end = source.indexOf('\r\n\r\n')
  return messageFileName((await simpleParser(end === -1 ? source : source.subarray(0, end + 4))).subject, 'eml', t)
}

export function mboxEntry(raw: Buffer | string, date: Date | string = new Date(), flags?: Set<string>) {
  const text = Buffer.isBuffer(raw) ? raw.toString('latin1') : Buffer.from(raw).toString('latin1')
  const body = text.replace(/\r\n/g, '\n').replace(/^(>*From )/gm, '>$1')
  const status = flags ? `Status: ${flags.has('\\Seen') ? 'RO' : 'O'}\n${flags.has('\\Flagged') ? 'X-Status: F\n' : ''}` : ''
  return Buffer.from(`From MAILER-DAEMON ${asctime(date)}\n${status}${body}${body.endsWith('\n') ? '' : '\n'}\n`, 'latin1')
}

function asctime(date: Date | string) {
  const given = new Date(date)
  const d = Number.isNaN(given.getTime()) ? new Date() : given
  const [day, , month, year, time] = d.toUTCString().replace(',', '').split(' ')
  const mday = String(d.getUTCDate()).padStart(2, ' ')
  return `${day} ${month} ${mday} ${time} ${year}`
}

export async function* messagesIn(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<FileMessage> {
  let head = Buffer.alloc(0)
  const iterator = chunks[Symbol.asyncIterator]()
  let ended = false
  while (head.length < 64 && !ended) {
    const { value, done } = await iterator.next()
    if (done) ended = true
    else head = Buffer.concat([head, Buffer.from(value)])
  }
  const rest = { [Symbol.asyncIterator]: () => iterator }
  const archive = archiveKind(head)
  if (archive) {
    const folder = await mkdtemp(join(tmpdir(), 'dispatch-import-'))
    try {
      const path = join(folder, `archive.${archive}`)
      await pipeline(
        (async function* () {
          yield head
          if (!ended) yield* rest
        })(),
        createWriteStream(path),
      )
      yield* archiveMessages(archive, path)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
    return
  }
  if (/^From /.test(head.toString('latin1'))) {
    yield* mbox(head, ended ? [] : rest)
    return
  }
  let all = head
  if (!ended) for await (const chunk of rest) all = Buffer.concat([all, Buffer.from(chunk)])
  const emlx = /^(\d+)[ \t]*\r?\n/.exec(all.toString('latin1', 0, 32))
  if (emlx) {
    const start = emlx[0].length
    const raw = all.subarray(start, start + Number(emlx[1]))
    const message = described(crlf(raw))
    const flags = /<key>flags<\/key>\s*<integer>(\d+)<\/integer>/.exec(all.subarray(start + raw.length).toString('latin1'))
    if (flags) Object.assign(message, { seen: Boolean(Number(flags[1]) & 1), flagged: Boolean(Number(flags[1]) & 16) })
    yield message
    return
  }
  if (!all.toString('latin1').trim()) return
  // Some apps write a byte order mark and blank lines before the first header.
  all = all.subarray((all.toString('latin1').match(/^(?:\xef\xbb\xbf)?(?:[ \t]*\r?\n)*/) as RegExpMatchArray)[0].length)
  if (!/^[\x21-\x39\x3b-\x7e]+:/.test(all.toString('latin1', 0, 200))) throw Object.assign(new Error(t('This isn’t a file of mail: Dispatch imports .eml, .emlx, mbox, .pst and .olm files.')), { status: 400 })
  yield described(crlf(all))
}

async function* mbox(head: Buffer, rest: AsyncIterable<Uint8Array> | Uint8Array[]) {
  let lines: Buffer[] | null = null
  let fromLine = ''
  let blank = true
  const done: FileMessage[] = []
  const finish = () => {
    if (!lines) return
    if (lines.length && lines[lines.length - 1].length === 2) lines.pop()
    const message = described(Buffer.concat(lines), fromLine)
    if (!message.deleted) done.push(message)
  }
  const line = (bytes: Buffer) => {
    const text = bytes.toString('latin1')
    // Some writers omit the date ("From MAILER-DAEMON", "From someone@example.com"); the first line of the file also counts.
    if (blank && (/^From \S*.*\b\d{4}\b/.test(text) || (!lines && /^From /.test(text)) || /^From (?:MAILER-DAEMON|\S+@\S+)\s*$/.test(text))) {
      finish()
      lines = []
      fromLine = text
      blank = false
      return
    }
    blank = /^\r?\n?$/.test(text)
    if (!lines) return
    const own = /^>+From /.test(text) ? bytes.subarray(1) : bytes
    lines.push(Buffer.concat([own.subarray(0, own.length - eolLength(own)), CRLF]))
  }
  let carry = Buffer.alloc(0)
  const take = (chunk: Buffer) => {
    const buffer = carry.length ? Buffer.concat([carry, chunk]) : chunk
    let start = 0
    for (let i; (i = buffer.indexOf(NL, start)) !== -1; start = i + 1) line(buffer.subarray(start, i + 1))
    carry = Buffer.from(buffer.subarray(start))
  }
  take(head)
  yield* done.splice(0)
  for await (const chunk of rest) {
    take(Buffer.from(chunk))
    yield* done.splice(0)
  }
  if (carry.length) line(carry)
  finish()
  yield* done.splice(0)
}

const CRLF = Buffer.from('\r\n')
const eolLength = (bytes: Buffer) => (bytes.at(-1) !== NL ? 0 : bytes.at(-2) === 13 ? 2 : 1)

const TAKEOUT_NAMES: Record<string, string> = { '\\Inbox': 'Inbox', '\\Sent': 'Sent', '\\Important': 'Important', '\\Starred': 'Starred', '\\Draft': 'Drafts', '\\Drafts': 'Drafts' }

export function takeoutLabels({ labels = [], flags = new Set(), role }: { labels?: Iterable<string>; flags?: Set<string>; role?: string | null }) {
  const named = [...labels].map((l) => TAKEOUT_NAMES[l] ?? (l.startsWith('\\') ? null : l)).filter((l): l is string => Boolean(l))
  if (role === 'spam') named.push('Spam')
  if (role === 'trash') named.push('Trash')
  if (flags.has('\\Flagged')) named.push('Starred')
  named.push(flags.has('\\Seen') ? 'Opened' : 'Unread')
  return [...new Set(named)]
}

export function withTakeoutLabels(raw: Buffer, labels: string[]) {
  const value = labels.map((l) => (/[",]/.test(l) ? `"${l.replace(/"/g, '\\"')}"` : l)).join(',')
  return Buffer.concat([Buffer.from(`X-Gmail-Labels: ${value}\r\n`, 'utf8'), raw])
}

function described(raw: Buffer, fromLine = ''): FileMessage {
  const end = raw.indexOf('\r\n\r\n')
  const headers = raw.toString('latin1', 0, end === -1 ? raw.length : end)
  const header = (name: string) => headerIn(headers, name)
  let seen = true
  let flagged = false
  let deleted = false
  const status = header('Status')
  if (status !== undefined) seen = status.includes('R')
  if (header('X-Status')?.includes('F')) flagged = true
  const mozilla = header('X-Mozilla-Status')
  if (mozilla && /^[0-9a-f]{1,4}$/i.test(mozilla)) {
    const bits = parseInt(mozilla, 16)
    seen = Boolean(bits & 1)
    flagged ||= Boolean(bits & 4)
    deleted = Boolean(bits & 8)
  }
  const labels = header('X-Gmail-Labels')?.split(',').map((l) => l.trim().toLowerCase())
  if (labels?.includes('unread')) seen = false
  if (labels?.includes('starred')) flagged = true
  const date = [header('Date'), fromLine.replace(/^From \S*\s*/, '').trim()].map((d) => d && new Date(d)).find((d) => d && !Number.isNaN(d.getTime()))
  return { raw: withoutHeaders(raw, (name) => KEPT.test(name)), messageId: header('Message-ID') || null, seen, flagged, deleted, date: (date as Date | undefined) ?? undefined }
}

const KEPT = /^(?:status|x-status|x-mozilla-[\w-]+|x-gmail-labels)$/
