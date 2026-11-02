/**
 * Raw MIME: a message's headers as written, before or without mailparser, and its parts for signing and encryption.
 * What gets signed or encrypted is a part's content (its Content-* headers plus its body) byte for byte; the message's
 * other headers stay outside.
 */

/** Header text with folded continuation lines joined into one line each. */
export const unfold = (text: string) => text.replace(/\r?\n[ \t]+/g, ' ')

/** The headers of a raw message as text: everything before the first blank line. */
export const headOf = (raw: string) => raw.split(/\r?\n\r?\n/)[0]

/** The first value of the header `name` in raw header text, unfolded and trimmed; undefined when there is none. */
export const headerIn = (headers: string, name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(unfold(headers))?.[1].trim()

/** The message with every line ending CRLF, as IMAP expects. */
export const crlf = (raw: Buffer) => Buffer.from(raw.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1')

/** Content with bare-LF line endings converted to CRLF; some clients sign or encrypt with LF only. Content with CRLF already is left byte for byte. */
export const crlfWhereBare = (buffer: Buffer) => (buffer.includes('\r\n') ? buffer : crlf(buffer))

/** Splits a message or MIME part at the end of its headers into header lines (folded continuations joined with CRLF) and body. */
export function entity(raw: Buffer) {
  const at = raw.subarray(0, 2).toString() === '\r\n' ? -2 : raw.indexOf('\r\n\r\n')
  if (at === -1) return { headers: raw.toString('latin1').split('\r\n').filter(Boolean), body: Buffer.alloc(0) }
  const headers: string[] = []
  for (const line of raw.subarray(0, Math.max(at, 0)).toString('latin1').split('\r\n')) {
    if (/^[ \t]/.test(line) && headers.length) headers[headers.length - 1] += `\r\n${line}`
    else if (line) headers.push(line)
  }
  return { headers, body: raw.subarray(at + 4) }
}

export const nameOf = (line: string) => line.slice(0, line.indexOf(':')).trim().toLowerCase()
/** The values of every header line (as `entity` gives them) named `name`, unfolded and trimmed. */
export const valuesOf = (headers: string[], name: string) => headers.filter((l) => nameOf(l) === name).map((l) => unfold(l.slice(l.indexOf(':') + 1)).trim())
export const valueOf = (headers: string[], name: string) => valuesOf(headers, name)[0] ?? ''
export const isContent = (line: string) => nameOf(line).startsWith('content-')

/** A part's body with its base64 transfer encoding undone. */
export function decoded(headers: string[], body: Buffer) {
  const encoding = valueOf(headers, 'content-transfer-encoding').toLowerCase()
  return encoding === 'base64' ? Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64') : body
}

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

