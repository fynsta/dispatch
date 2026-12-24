import { textIn } from './mime.ts'

export type Line = { name: string; params: Record<string, string>; value: string; raw: string }
export type Component = { name: string; lines: Line[]; children: Component[] }

export function components(text: string): Component[] {
  const root: Component = { name: 'ROOT', lines: [], children: [] }
  const stack = [root]
  const lines: string[] = []
  for (const raw of unfoldedLines(text)) {
    const last = lines.at(-1)
    if (last?.endsWith('=') && /;(?:ENCODING=)?QUOTED-PRINTABLE/i.test(last.split(':')[0])) lines[lines.length - 1] = last.slice(0, -1) + raw
    else if (raw.trim()) lines.push(raw)
  }
  for (const raw of lines) {
    const read = line(raw)
    const here = (stack.at(-1) as Component)
    if (read.name === 'BEGIN') {
      const child: Component = { name: read.value.toUpperCase(), lines: [], children: [] }
      here.children.push(child)
      stack.push(child)
    } else if (read.name === 'END') {
      if (stack.length > 1) stack.pop()
    } else here.lines.push(read)
  }
  return root.children
}

export const unfoldedLines = (text: string) => text.replace(/^﻿/, '').replace(/(?:\r\n|\n|\r)[ \t]/g, '').split(/\r\n|\n|\r/)

export const PRODID ='PRODID:-//Dispatch//Dispatch//EN'

export const line = (raw: string): Line => ({ ...contentLine(raw), raw })

export const block = (c: Component): string[] => [`BEGIN:${c.name}`, ...c.lines.map((l) => l.raw), ...c.children.flatMap(block), `END:${c.name}`]

export const written = (c: Component) => contentText(block(c))

function contentLine(raw: string): Omit<Line, 'raw'> {
  const parts = []
  let quoted = false
  let start = 0
  let end = raw.length
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (c === '"') quoted = !quoted
    else if (!quoted && c === ';') (parts.push(raw.slice(start, i)), (start = i + 1))
    else if (!quoted && c === ':') {
      end = i
      break
    }
  }
  parts.push(raw.slice(start, end))
  const [name, ...params] = parts
  const merged: Record<string, string> = {}
  for (const p of params) {
    const at = p.indexOf('=')
    // vCard 2.1 gives a TYPE as a bare value.
    const key = at < 0 ? 'TYPE' : p.slice(0, at).toUpperCase()
    const value = (at < 0 ? p : p.slice(at + 1)).replace(/^"|"$/g, '')
    merged[key] = key in merged ? `${merged[key]},${value}` : value
  }
  return { name: name.toUpperCase(), params: merged, value: raw.slice(end + 1) }
}

export const quotedPrintable = (value: string, charset?: string) =>
  textIn(Buffer.from(value.replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1'), charset)

export const unescape = (value = '') => value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))

export function foldLine(line: string) {
  const chunks: string[] = []
  let rest = Buffer.from(line)
  while (rest.length > 75) {
    let cut: number = chunks.length ? 74 : 75
    while ((rest[cut] & 0xc0) === 0x80) cut--
    chunks.push(rest.subarray(0, cut).toString())
    rest = rest.subarray(cut)
  }
  chunks.push(rest.toString())
  return chunks.join('\r\n ')
}

export const contentText = (lines: string[]) => lines.map((l) => foldLine(l.replace(/[\r\n]+/g, ' '))).join('\r\n') + '\r\n'

export const escapeText = (value = '') => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
