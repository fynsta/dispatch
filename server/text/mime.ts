import libqp from 'libqp'
import addressparser from 'nodemailer/lib/addressparser'
import { parseHeaderValue } from 'nodemailer/lib/mime-funcs'

export const unfold = (text: string) => text.replace(/\r?\n[ \t]+/g, ' ')

export const headOf = (raw: string) => raw.split(/\r?\n\r?\n/)[0]

export const headerIn = (headers: string, name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(unfold(headers))?.[1].trim()

export const crlf = (raw: Buffer) => Buffer.from(crlfText(raw.toString('latin1')), 'latin1')

export const crlfText = (text: string) => text.replace(/\r?\n/g, '\r\n')

export const crlfWhereBare = (buffer: Buffer) => (buffer.includes('\r\n') ? buffer : crlf(buffer))

export function headerLines(block: string) {
  const lines: string[] = []
  for (const line of block.split('\r\n')) {
    if (/^[ \t]/.test(line) && lines.length) lines[lines.length - 1] += `\r\n${line}`
    else if (line) lines.push(line)
  }
  return lines
}

export function entity(raw: Buffer) {
  const at = raw.subarray(0, 2).toString() === '\r\n' ? -2 : raw.indexOf('\r\n\r\n')
  if (at === -1) return { headers: raw.toString('latin1').split('\r\n').filter(Boolean), body: Buffer.alloc(0) }
  return { headers: headerLines(raw.subarray(0, Math.max(at, 0)).toString('latin1')), body: raw.subarray(at + 4) }
}

export const messageIdIn = (raw: Uint8Array) => headerIn(headOf(Buffer.from(raw).toString('latin1')), 'message-id')?.match(/<[^<>\s]+>/)?.[0] ?? null

export function withoutHeaders(raw: Buffer, drop: (name: string) => boolean) {
  const end = raw.indexOf('\r\n\r\n')
  if (end === -1) return raw
  const lines = headerLines(raw.toString('latin1', 0, end))
  const kept = lines.filter((h) => !drop(headerName(h)))
  return kept.length === lines.length ? raw : Buffer.concat([Buffer.from(kept.join('\r\n'), 'latin1'), raw.subarray(end)])
}

const HOW_MADE = /^(content-[\w-]+|mime-version):/i

export function withHeaders(composed: Buffer, headers: string) {
  const end = composed.indexOf('\r\n\r\n')
  const own = headerLines(composed.toString('latin1', 0, end)).filter((h) => HOW_MADE.test(h))
  const kept = headerLines(headers.replace(/\r?\n/g, '\r\n')).filter((h) => /^[\x21-\x39\x3b-\x7e]+:/.test(h) && !HOW_MADE.test(h))
  return Buffer.concat([Buffer.from([...kept, ...own].join('\r\n'), 'utf8'), composed.subarray(end)])
}

export function textOfBytes(bytes: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export function textIn(bytes: Uint8Array, charset?: string | null) {
  try {
    if (charset) return new TextDecoder(charset).decode(bytes)
  } catch {
  }
  return textOfBytes(bytes)
}

export const headerName = (line: string) => line.slice(0, line.indexOf(':')).trim().toLowerCase()
export const valuesOf = (headers: string[], name: string) => headers.filter((l) => headerName(l) === name).map((l) => unfold(l.slice(l.indexOf(':') + 1)).trim())
export const valueOf = (headers: string[], name: string) => valuesOf(headers, name)[0] ?? ''
const isContent = (line: string) => headerName(line).startsWith('content-')

export function decoded(headers: string[], body: Buffer) {
  const encoding = valueOf(headers, 'content-transfer-encoding').toLowerCase()
  if (encoding === 'base64') return Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64')
  return encoding === 'quoted-printable' ? libqp.decode(body.toString('latin1')) : body
}

export const contentTypeOf = (headers: string[]) => parseHeaderValue(valueOf(headers, 'content-type') || 'text/plain')

export const senderOf = (headers: string[]) => addressparser(valueOf(headers, 'from'), { flatten: true })[0]?.address?.toLowerCase()

export const base64Lines = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64').match(/.{1,76}/g) ?? []

export function withContent(headers: string[], inner: Buffer) {
  const { headers: innerHeaders, body } = entity(crlfWhereBare(inner))
  const head = [...headers.filter((l) => !isContent(l)), ...innerHeaders.filter(isContent)]
  return Buffer.concat([Buffer.from(`${head.join('\r\n')}\r\n\r\n`, 'latin1'), body])
}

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

export function contentOf(raw: Buffer | string) {
  const { headers, body } = entity(crlf(typeof raw === 'string' ? Buffer.from(raw, 'latin1') : raw))
  return { outer: headers.filter((l) => !isContent(l)), content: Buffer.concat([Buffer.from(`${headers.filter(isContent).join('\r\n')}\r\n\r\n`, 'latin1'), body]) }
}

