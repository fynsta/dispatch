/**
 * Raw MIME: a message's headers as written, before or without mailparser, and its parts for signing and encryption.
 * What gets signed or encrypted is a part's content (its Content-* headers plus its body) byte for byte; the message's
 * other headers stay outside.
 */
import libqp from 'libqp'
import addressparser from 'nodemailer/lib/addressparser'
import { parseHeaderValue } from 'nodemailer/lib/mime-funcs'

/** Header text with folded continuation lines joined into one line each. */
export const unfold = (text: string) => text.replace(/\r?\n[ \t]+/g, ' ')

/** The headers of a raw message as text: everything before the first blank line. */
export const headOf = (raw: string) => raw.split(/\r?\n\r?\n/)[0]

/** The first value of the header `name` in raw header text, unfolded and trimmed; undefined when there is none. */
export const headerIn = (headers: string, name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(unfold(headers))?.[1].trim()

/** The message with every line ending CRLF, as IMAP expects. */
export const crlf = (raw: Buffer) => Buffer.from(crlfText(raw.toString('latin1')), 'latin1')

/** `text` with every line ending CRLF. */
export const crlfText = (text: string) => text.replace(/\r?\n/g, '\r\n')

/** Content with bare-LF line endings converted to CRLF; some clients sign or encrypt with LF only. Content with CRLF already is left byte for byte. */
export const crlfWhereBare = (buffer: Buffer) => (buffer.includes('\r\n') ? buffer : crlf(buffer))

/** A CRLF header block as header lines, each joined with its folded continuation lines by CRLF. */
export function headerLines(block: string) {
  const lines: string[] = []
  for (const line of block.split('\r\n')) {
    if (/^[ \t]/.test(line) && lines.length) lines[lines.length - 1] += `\r\n${line}`
    else if (line) lines.push(line)
  }
  return lines
}

/** Splits a message or MIME part at the end of its headers into header lines (folded continuations joined with CRLF) and body. */
export function entity(raw: Buffer) {
  const at = raw.subarray(0, 2).toString() === '\r\n' ? -2 : raw.indexOf('\r\n\r\n')
  if (at === -1) return { headers: raw.toString('latin1').split('\r\n').filter(Boolean), body: Buffer.alloc(0) }
  return { headers: headerLines(raw.subarray(0, Math.max(at, 0)).toString('latin1')), body: raw.subarray(at + 4) }
}

/** The Message-ID in a raw message's headers, in angle brackets; null where it has none. */
export const messageIdIn = (raw: Uint8Array) => headerIn(headOf(Buffer.from(raw).toString('latin1')), 'message-id')?.match(/<[^<>\s]+>/)?.[0] ?? null

/** A raw message without the headers whose lower-cased name `drop` says to leave out; the message itself when none is. */
export function withoutHeaders(raw: Buffer, drop: (name: string) => boolean) {
  const end = raw.indexOf('\r\n\r\n')
  if (end === -1) return raw
  const lines = headerLines(raw.toString('latin1', 0, end))
  const kept = lines.filter((h) => !drop(headerName(h)))
  return kept.length === lines.length ? raw : Buffer.concat([Buffer.from(kept.join('\r\n'), 'latin1'), raw.subarray(end)])
}

const HOW_MADE = /^(content-[\w-]+|mime-version):/i

/** Replaces the headers `composed` was built with by the message's original `headers`, except those describing its body structure. */
export function withHeaders(composed: Buffer, headers: string) {
  const end = composed.indexOf('\r\n\r\n')
  const own = headerLines(composed.toString('latin1', 0, end)).filter((h) => HOW_MADE.test(h))
  // Outlook stores the header block as received, sometimes with an extra non-header line in front.
  const kept = headerLines(headers.replace(/\r?\n/g, '\r\n')).filter((h) => /^[\x21-\x39\x3b-\x7e]+:/.test(h) && !HOW_MADE.test(h))
  return Buffer.concat([Buffer.from([...kept, ...own].join('\r\n'), 'utf8'), composed.subarray(end)])
}

/** Bytes as text: UTF-8, or Windows-1252 when they aren't valid UTF-8 (8-bit mail in an older charset), which keeps ä and é instead of �. */
export function textOfBytes(bytes: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** Bytes as text in `charset`, as a header declares it; as `textOfBytes` reads them when none is given or it is unknown. */
export function textIn(bytes: Uint8Array, charset?: string | null) {
  try {
    if (charset) return new TextDecoder(charset).decode(bytes)
  } catch {
    // An unknown charset is read as none.
  }
  return textOfBytes(bytes)
}

const headerName = (line: string) => line.slice(0, line.indexOf(':')).trim().toLowerCase()
/** The values of every header line (as `entity` gives them) named `name`, unfolded and trimmed. */
export const valuesOf = (headers: string[], name: string) => headers.filter((l) => headerName(l) === name).map((l) => unfold(l.slice(l.indexOf(':') + 1)).trim())
export const valueOf = (headers: string[], name: string) => valuesOf(headers, name)[0] ?? ''
const isContent = (line: string) => headerName(line).startsWith('content-')

/** A part's body with its base64 or quoted-printable transfer encoding undone. */
export function decoded(headers: string[], body: Buffer) {
  const encoding = valueOf(headers, 'content-transfer-encoding').toLowerCase()
  if (encoding === 'base64') return Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64')
  return encoding === 'quoted-printable' ? libqp.decode(body.toString('latin1')) : body
}

/** A part's Content-Type as { value, params }, text/plain when it has none. */
export const contentTypeOf = (headers: string[]) => parseHeaderValue(valueOf(headers, 'content-type') || 'text/plain')

/** The address in a part's From header, lower-cased. */
export const senderOf = (headers: string[]) => addressparser(valueOf(headers, 'from'), { flatten: true })[0]?.address?.toLowerCase()

/** `bytes` in base64, as lines of 76 characters. */
export const base64Lines = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64').match(/.{1,76}/g) ?? []

/** Replaces the message's Content-* headers and body with those of `inner`, keeping its other headers. */
export function withContent(headers: string[], inner: Buffer) {
  const { headers: innerHeaders, body } = entity(crlfWhereBare(inner))
  const head = [...headers.filter((l) => !isContent(l)), ...innerHeaders.filter(isContent)]
  return Buffer.concat([Buffer.from(`${head.join('\r\n')}\r\n\r\n`, 'latin1'), body])
}

/** The signed content (first part, byte for byte) and the signature part of a multipart/signed body; null if malformed. */
export function signedParts(body: Buffer, boundary: string) {
  const delimiter = Buffer.from(`\r\n--${boundary}`)
  const first = Buffer.concat([Buffer.from('\r\n'), body]).indexOf(delimiter)
  if (first === -1) return null
  const start = body.indexOf('\r\n', first) + 2
  const end = body.indexOf(delimiter, start)
  if (end === -1) return null
  const after = body.indexOf('\r\n', end + 2) + 2
  const close = body.indexOf(delimiter, after)
  return { content: body.subarray(start, end), signature: body.subarray(after, close === -1 ? body.length : close) }
}

/** The parts of a multipart body, byte for byte, without the boundary lines. */
export function partsOf(body: Buffer, boundary: string) {
  const delimiter = Buffer.from(`\r\n--${boundary}`)
  const text = Buffer.concat([Buffer.from('\r\n'), body])
  const parts = []
  let at = text.indexOf(delimiter)
  while (at !== -1) {
    const start = text.indexOf('\r\n', at + delimiter.length)
    if (start === -1 || text.subarray(at + delimiter.length, at + delimiter.length + 2).toString() === '--') break
    const next = text.indexOf(delimiter, start + 2)
    parts.push(text.subarray(start + 2, next === -1 ? text.length : next))
    at = next
  }
  return parts
}

/** Normalizes `raw` to CRLF and splits it into `outer` (non-Content headers) and `content` (Content-* headers plus body). */
export function contentOf(raw: Buffer | string) {
  const { headers, body } = entity(crlf(typeof raw === 'string' ? Buffer.from(raw, 'latin1') : raw))
  return { outer: headers.filter((l) => !isContent(l)), content: Buffer.concat([Buffer.from(`${headers.filter(isContent).join('\r\n')}\r\n\r\n`, 'latin1'), body]) }
}

