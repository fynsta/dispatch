/*
 * Mail as files, as other mail apps keep and exchange it: a message as an .eml file, Apple Mail's own .emlx, and mbox,
 * many messages in one file, which Apple Mail, Thunderbird and Google Takeout export and import. Dispatch writes .eml and
 * mbox, and reads all three into a folder (see `importInto` in mail.ts).
 *
 * mbox is read and written as mboxrd: each message starts with a "From " line, and a line of its own that starts with
 * "From ", after any number of ">", gets one more ">" in front, which reading takes away again.
 */

import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { archiveKind, archiveMessages } from './archives.ts'
import { t } from '../words.ts'

const NL = 10

/**
 * A message read from a file of mail; `folders`, for one from Outlook's archives, the folders it was in.
 */
export type FileMessage = { raw: Buffer; messageId: string | null; seen: boolean; flagged: boolean; deleted?: boolean; date?: Date; folders?: string[] }

/**
 * A name for a file of mail, which the file system takes: the subject, without slashes or colons, and `ext`.
 */
export function fileName(subject: string | null | undefined, ext: string) {
  const name = String(subject ?? '').replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim()
  return `${name || 'Message'}.${ext}`
}

/**
 * A message as it goes into an mbox file: its "From " line with `date`, then, with `flags` (IMAP's, as a Set), Status and
 * X-Status saying whether it was read and flagged, as mbox files keep it, then its lines ending in LF, escaped, and a blank line.
 */
export function mboxEntry(raw: Buffer | string, date: Date | string = new Date(), flags?: Set<string>) {
  const text = Buffer.isBuffer(raw) ? raw.toString('latin1') : Buffer.from(raw).toString('latin1')
  const body = text.replace(/\r\n/g, '\n').replace(/^(>*From )/gm, '>$1')
  const status = flags ? `Status: ${flags.has('\\Seen') ? 'RO' : 'O'}\n${flags.has('\\Flagged') ? 'X-Status: F\n' : ''}` : ''
  return Buffer.from(`From MAILER-DAEMON ${asctime(date)}\n${status}${body}${body.endsWith('\n') ? '' : '\n'}\n`, 'latin1')
}

// The date as a "From " line has it, in UTC: Thu Jan  1 00:00:00 2026.
function asctime(date: Date | string) {
  const given = new Date(date)
  const d = Number.isNaN(given.getTime()) ? new Date() : given
  const [day, , month, year, time] = d.toUTCString().replace(',', '').split(' ')
  const mday = String(d.getUTCDate()).padStart(2, ' ')
  return `${day} ${month} ${mday} ${time} ${year}`
}

/**
 * Each message in a file of mail, from its content's `chunks` (Buffers, as a request's body comes): one for an .eml file,
 * one for an .emlx, every one in an mbox file, read as it comes so that one of gigabytes need not be held at once, and
 * every one in Outlook's archives, .pst and .olm, with the folders each was in (see archives.js). Each is
 * `{ raw, messageId, seen, flagged, date }`: its lines end in CRLF, as IMAP takes them; whether it was read and flagged as
 * the file says, else read; its date for the folder to sort it by. Messages Thunderbird deleted but kept in the file are left out.
 */
export async function* messagesIn(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<FileMessage> {
  let head = Buffer.alloc(0)
  const iterator = chunks[Symbol.asyncIterator]()
  // Enough of the start to tell what kind of file it is.
  let ended = false
  while (head.length < 64 && !ended) {
    const { value, done } = await iterator.next()
    if (done) ended = true
    else head = Buffer.concat([head, Buffer.from(value)])
  }
  const rest = { [Symbol.asyncIterator]: () => iterator }
  // Outlook's archives are read from a file, as they are not read from start to end: written to one of their own first.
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
    // After the message, a property list whose flags say whether it was read (1) and flagged (16).
    const flags = /<key>flags<\/key>\s*<integer>(\d+)<\/integer>/.exec(all.subarray(start + raw.length).toString('latin1'))
    if (flags) Object.assign(message, { seen: Boolean(Number(flags[1]) & 1), flagged: Boolean(Number(flags[1]) & 16) })
    yield message
    return
  }
  if (!all.toString('latin1').trim()) return
  // A message starts with a header, a name and a colon; a byte order mark and blank lines before it, as some apps write, are not part of it.
  all = all.subarray((all.toString('latin1').match(/^(?:\xef\xbb\xbf)?(?:[ \t]*\r?\n)*/) as RegExpMatchArray)[0].length)
  if (!/^[\x21-\x39\x3b-\x7e]+:/.test(all.toString('latin1', 0, 200))) throw Object.assign(new Error(t('This isn’t a file of mail: Dispatch imports .eml, .emlx, mbox, .pst and .olm files.')), { status: 400 })
  yield described(crlf(all))
}

// The messages of an mbox file, a line at a time. A "From " line starts one at the file's start or after a blank line,
// as long as it has a year in it, as each written by an app does; another stays in the message.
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
    // Some writers leave the date off: a line of just "From MAILER-DAEMON" or "From someone@example.com", or whatever the file starts with.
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

/**
 * The message with every line ending in CRLF, as IMAP takes it.
 */
export function crlf(raw: Buffer) {
  return Buffer.from(raw.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1')
}

// Gmail's own labels as Google Takeout names them.
const TAKEOUT_NAMES: Record<string, string> = { '\\Inbox': 'Inbox', '\\Sent': 'Sent', '\\Important': 'Important', '\\Starred': 'Starred', '\\Draft': 'Drafts', '\\Drafts': 'Drafts' }

/**
 * A Gmail message's labels as Google Takeout writes them, which other apps and Dispatch's import read: its own labels by
 * name, Gmail's own as Takeout names them, Spam or Trash for one in `role`'s folder, Starred for one flagged, and Opened
 * or Unread.
 */
export function takeoutLabels({ labels = [], flags = new Set(), role }: { labels?: Iterable<string>; flags?: Set<string>; role?: string | null }) {
  const named = [...labels].map((l) => TAKEOUT_NAMES[l] ?? (l.startsWith('\\') ? null : l)).filter((l): l is string => Boolean(l))
  if (role === 'spam') named.push('Spam')
  if (role === 'trash') named.push('Trash')
  if (flags.has('\\Flagged')) named.push('Starred')
  named.push(flags.has('\\Seen') ? 'Opened' : 'Unread')
  return [...new Set(named)]
}

/** A message with an X-Gmail-Labels header first, as Takeout writes it; a label with a comma or quote is quoted. */
export function withTakeoutLabels(raw: Buffer, labels: string[]) {
  const value = labels.map((l) => (/[",]/.test(l) ? `"${l.replace(/"/g, '\\"')}"` : l)).join(',')
  return Buffer.concat([Buffer.from(`X-Gmail-Labels: ${value}\r\n`, 'utf8'), raw])
}

/**
 * A message with what its headers say of it: its Message-ID, and whether it was read and flagged, as the app that wrote
 * the file marks it: Status and X-Status (Apple Mail, mutt), X-Mozilla-Status (Thunderbird, which also marks those it
 * deleted) or X-Gmail-Labels (Google Takeout). Mail that says nothing of it was read, as mail kept is.
 */
function described(raw: Buffer, fromLine = ''): FileMessage {
  const end = raw.indexOf('\r\n\r\n')
  const headers = raw.toString('latin1', 0, end === -1 ? raw.length : end).replace(/\r\n[ \t]+/g, ' ')
  const header = (name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(headers)?.[1].trim()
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
  return { raw: unkept(raw, end), messageId: header('Message-ID') || null, seen, flagged, deleted, date: (date as Date | undefined) ?? undefined }
}

// The headers a file keeps flags in (Google's labels among them) are the file's, not the mail's: once read, they go, so
// that a message exported again says only what its flags are then.
const KEPT = /^(?:status|x-status|x-mozilla-[\w-]+|x-gmail-labels):/i
function unkept(raw: Buffer, end: number) {
  if (end === -1) return raw
  const lines = raw.toString('latin1', 0, end).split('\r\n')
  const kept = lines.filter((line, i) => !KEPT.test(line) && !(/^[ \t]/.test(line) && lines.slice(0, i).findLast((l) => !/^[ \t]/.test(l))?.match(KEPT)))
  return kept.length === lines.length ? raw : Buffer.concat([Buffer.from(kept.join('\r\n'), 'latin1'), raw.subarray(end)])
}
