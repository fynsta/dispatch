/**
 * MIME as signing and encrypting take messages apart and put them together: what is signed or encrypted is a part's
 * content, its headers that say what it is and its body, exactly as it was; the message's other headers stay outside.
 */

/**
 * A message or MIME part split where its headers end: its header lines, each with its folded continuations, and its body.
 */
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
export const valueOf = (headers: string[], name: string) => {
  const line = headers.find((l) => nameOf(l) === name)
  return line ? line.slice(line.indexOf(':') + 1).replace(/\r\n[ \t]+/g, ' ').trim() : ''
}
export const isContent = (line: string) => nameOf(line).startsWith('content-')

/**
 * A part's body as bytes, undoing its transfer encoding.
 */
export function decoded(headers: string[], body: Buffer) {
  const encoding = valueOf(headers, 'content-transfer-encoding').toLowerCase()
  return encoding === 'base64' ? Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64') : body
}

/** Some clients end the lines of what they encrypt or sign opaquely with LF alone; a message's lines end with CRLF. */
export const crlf = (buffer: Buffer) => (buffer.includes('\r\n') ? buffer : Buffer.from(buffer.toString('latin1').replace(/\n/g, '\r\n'), 'latin1'))

/**
 * The message with its content, the headers that say what it is and its body, swapped for `inner`'s.
 */
export function withContent(headers: string[], inner: Buffer) {
  const { headers: innerHeaders, body } = entity(crlf(inner))
  const head = [...headers.filter((l) => !isContent(l)), ...innerHeaders.filter(isContent)]
  return Buffer.concat([Buffer.from(`${head.join('\r\n')}\r\n\r\n`, 'latin1'), body])
}

/**
 * The first part of a multipart/signed body, exactly as it was signed, and the signature part after it.
 */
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

/**
 * The parts of a multipart body, each exactly as it was, without the lines between them.
 */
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

/**
 * The message `raw`, CRLF throughout, split into its other headers and its content: the headers that say what it is, and its body.
 */
export function contentOf(raw: Buffer | string) {
  const { headers, body } = entity(Buffer.from(raw.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1'))
  return { outer: headers.filter((l) => !isContent(l)), content: Buffer.concat([Buffer.from(`${headers.filter(isContent).join('\r\n')}\r\n\r\n`, 'latin1'), body]) }
}

