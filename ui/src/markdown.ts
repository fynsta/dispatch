/*
 * Formatting while writing. A message is written in Markdown, which the server sends as HTML; these are the edits its
 * shortcuts make to the text. Each replaces `from`–`to` with `insert`, then selects `select`.
 */
export type Edit = { from: number; to: number; insert: string; select: [number, number] }

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+/

/** Puts `mark` around the selection, or takes it away where it is there already: ** for bold, * for italic. */
export function wrap(text: string, start: number, end: number, mark: string): Edit {
  const n = mark.length
  const around = (m: string) => text.slice(start - m.length, start) === m && text.slice(end, end + m.length) === m
  // Italic inside bold, ***so***, is there; bold alone, **so**, is not.
  if (around(mark) && !(mark === '*' && around('**') && !around('***'))) return { from: start - n, to: end + n, insert: text.slice(start, end), select: [start - n, end - n] }
  const selected = text.slice(start, end)
  if (selected.length > 2 * n && selected.startsWith(mark) && selected.endsWith(mark))
    return { from: start, to: end, insert: selected.slice(n, -n), select: [start, end - 2 * n] }
  return { from: start, to: end, insert: mark + selected + mark, select: [start + n, end + n] }
}

/** A link of the selection: the address goes in next, or, if the selection is an address, the words for it. */
export function link(text: string, start: number, end: number): Edit {
  const selected = text.slice(start, end)
  if (/^(?:https?:\/\/|mailto:|www\.)\S+$/i.test(selected.trim())) return { from: start, to: end, insert: `[](${selected.trim()})`, select: [start + 1, start + 1] }
  const at = start + selected.length + 3
  return { from: start, to: end, insert: `[${selected}]()`, select: [at, at] }
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1

/** Turns the lines of the selection into a list or a quote, or back into plain lines if they all are one already. */
export function toggleLines(text: string, start: number, end: number, kind: 'bullets' | 'numbers' | 'quote'): Edit {
  const from = lineStart(text, start)
  const lineEnd = text.indexOf('\n', end > start && text[end - 1] === '\n' ? end - 1 : end)
  const to = lineEnd < 0 ? text.length : lineEnd
  const lines = text.slice(from, to).split('\n')
  const marked = { bullets: /^- /, numbers: /^\d{1,9}\. /, quote: /^> ?/ }[kind]
  // Blank lines among others stay as they are; a blank line alone starts the list or quote.
  const skipped = (line: string) => lines.length > 1 && !line.trim()
  const every = lines.every((line) => skipped(line) || marked.test(line))
  let n = 0
  const changed = lines.map((line) => {
    if (every) return line.replace(marked, '')
    if (skipped(line)) return line
    // A line already in another list, or none, takes this one's mark in place of the other's.
    const bare = kind === 'quote' ? line : line.replace(LIST_ITEM, '')
    return `${kind === 'bullets' ? '- ' : kind === 'numbers' ? `${++n}. ` : '> '}${bare}`
  })
  const insert = changed.join('\n')
  if (start !== end || lines.length > 1) return { from, to, insert, select: [from, from + insert.length] }
  // The caret stays where it was in the line's text.
  const at = Math.max(from, start + insert.length - lines[0].length)
  return { from, to, insert, select: [at, at] }
}

/** Enter in a list item starts the next one; in an empty one, it ends the list. Undefined anywhere else. */
export function continueList(text: string, at: number): Edit | undefined {
  const from = lineStart(text, at)
  const line = text.slice(from, at)
  const item = line.match(LIST_ITEM)
  if (!item) return undefined
  if (line.length === item[0].length && !text.slice(at).split('\n')[0].trim()) return { from, to: at, insert: '', select: [from, from] }
  const number = item[2].match(/^(\d+)(.)$/)
  const marker = number ? `${Number(number[1]) + 1}${number[2]}` : item[2]
  const insert = `\n${item[1]}${marker} `
  return { from: at, to: at, insert, select: [at + insert.length, at + insert.length] }
}
