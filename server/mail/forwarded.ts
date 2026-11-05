import type { Person } from '../api/mail.js'
import { nameOf } from './addresses.ts'
import { wordsFor } from '../languages.ts'
import { QUOTES, forwardSubject, forwardedStart, quoteIn, runsToEnd } from './quoting.ts'
import { VOCABULARY } from '../vocabulary.ts'

/*
 * Finds the mail a forward passes on, by the header the sender's app writes above it ("Forwarded message", then From,
 * Date, Subject, To), so the reader can show it as a separate card. The header uses the forwarder's language, which
 * may differ from the mail's, so labels of every language are tried.
 */
const LANGUAGES = Object.keys(VOCABULARY)
const FIELD = /^([^:：<>@\n]{1,30}?)\s*[:：]\s*(.*)$/
// Elements that wrap the whole forwarded mail in Gmail, Apple Mail and Thunderbird.
const CONTAINERS = `${QUOTES}, .moz-forward-container`
const BLOCK = /^(?:address|article|aside|blockquote|center|dd|div|dl|dt|figure|footer|h[1-6]|header|hr|li|ol|p|pre|section|table|tbody|thead|tfoot|tr|ul)$/
const DEEPEST = 8

/** The fields of a forward header describing the original mail. */
export type ForwardHeader = { from: Person; date: string; subject: string; to: Person[]; cc: Person[] }
type Field = { label: string; value: string; line: number }

/** Cheap pre-check: whether the HTML or text could contain a forward, so other mail isn't searched further. */
export const mayForward = (mail: string, subject = ''): boolean => forwardSubject(subject) || wordsFor('forward', LANGUAGES).test(mail)

/** Parses a person from a header value: `Anna <anna@x>`, Outlook's `Anna [mailto:anna@x]`, or a bare address. */
export function personIn(value: string): Person {
  const address = (value.match(/[<[](?:mailto:)?([^\s<>[\]]+@[^\s<>[\]]+)[>\]]/i)?.[1] ?? value.match(/[^\s<>"',;:[\]]+@[^\s<>"',;[\]]+/)?.[0])?.toLowerCase()
  const name = nameOf(value.replace(/[<[][^<>[\]]*[>\]]/g, ''), address)
  return { ...(name && { name }), ...(address && { address }) }
}

/**
 * Everyone in a field, split at semicolons outside quotes and brackets as Outlook separates them, or else at commas; a
 * piece without an address is the start of the next one's name, as in Outlook's `Weber, Clara <clara@x>`.
 */
function peopleIn(value: string): Person[] {
  const pieces = value.match(value.includes(';') ? /(?:"[^"]*"|<[^>]*>|\[[^\]]*\]|[^;])+/g : /(?:"[^"]*"|<[^>]*>|\[[^\]]*\]|[^,])+/g) ?? []
  const people: string[] = []
  let name = ''
  for (const piece of pieces) {
    const one = name ? `${name},${piece}` : piece
    name = one.includes('@') ? '' : one
    if (!name) people.push(one)
  }
  if (name) people.push(...name.split(','))
  return people.map((one) => personIn(one.trim())).filter((p) => p.name || p.address)
}

const labelIs = (feature: string, field: Field) => wordsFor(feature, LANGUAGES).test(`${field.label}: ${field.value || '-'}`)

/**
 * The forward header at the top of `lines`: after an optional "Forwarded message" line or rule, labelled fields, one of
 * which says who it was from. `end` is the index of the last field's line.
 */
export function headerIn(lines: string[]): (ForwardHeader & { end: number }) | null {
  let at = 0
  const blank = () => {
    while (at < lines.length && !lines[at].trim()) at++
  }
  blank()
  if (at < lines.length && (forwardedStart(lines[at].trim(), LANGUAGES) >= 0 || /^-{3,}.*-{3,}$|^_{10,}$/.test(lines[at].trim()))) (at++, blank())
  const fields: Field[] = []
  for (; at < lines.length; at++) {
    const line = lines[at].trim()
    const field = line.match(FIELD)
    if (field) fields.push({ label: field[1], value: field[2], line: at })
    // A long address list wraps onto the next line.
    else if (fields.length && line.includes('@') && !/[:：]/.test(line)) Object.assign(fields.at(-1)!, { value: `${fields.at(-1)!.value} ${line}`, line: at })
    else break
  }
  if (fields.length < 2) return null
  const from = fields.find((f) => labelIs('from', f)) ?? fields.find((f) => f.value.includes('@'))
  if (!from) return null
  const date = fields.find((f) => f !== from && labelIs('sent', f))
  const subject = fields.find((f) => f !== from && labelIs('subject', f))
  // The first remaining field is the recipient, wherever the app puts it (Gmail and Apple Mail after the subject, Outlook before).
  const cc = fields.find((f) => f !== from && labelIs('cc', f))
  const to = fields.find((f) => f !== from && f !== date && f !== subject && f !== cc)
  return {
    from: personIn(from.value),
    date: date?.value ?? '',
    subject: subject?.value ?? '',
    to: to ? peopleIn(to.value) : [],
    cc: cc ? peopleIn(cc.value) : [],
    end: fields.at(-1)!.line,
  }
}

/** Whether a line may begin the header of a forward that only its subject marks, as Outlook writes: a rule, an "Original message" line, or a From field. */
const beginsUnmarked = (line: string) =>
  /^_{10,}$/.test(line) || (/^-{3,}/.test(line) && wordsFor('original', LANGUAGES).test(line)) || (FIELD.test(line) && wordsFor('from', LANGUAGES).test(line))

/**
 * Splits plain text at the forward: `note` (what the forwarder wrote), `header`, and `text` (the forwarded mail); null if
 * there is none. Outlook writes no "Forwarded message" line, so when the subject marks a forward its header suffices.
 */
export function forwardInText(
  text: string,
  subject = '',
): { note: string; header: ForwardHeader; text: string } | null {
  if (!mayForward(text, subject)) return null
  const lines = text.split(/\r?\n/)
  const forward = forwardSubject(subject)
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at].trim()
    const begins = forwardedStart(line, LANGUAGES) >= 0 || (forward && beginsUnmarked(line))
    const found = begins && headerIn(lines.slice(at))
    if (!found) continue
    const { end, ...header } = found
    return {
      note: lines.slice(0, at).join('\n').replace(/\s+$/, ''),
      header,
      text: lines.slice(at + end + 1).join('\n').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, ''),
    }
  }
  return null
}

/** Text for the list preview: the forwarder's note if any, else the forwarded mail, descending through nested forwards. */
export function shownFirst(text: string, subject = ''): string {
  for (let depth = 0; depth < DEEPEST; depth++) {
    const forward = forwardInText(text, subject)
    if (!forward) return text
    if (forward.note) return forward.note
    text = forward.text
    subject = forward.header.subject
  }
  return text
}

/** The sender of the forwarded mail; null if the mail contains no forward. */
export function originOf(text: string, subject = ''): Person | null {
  const from = forwardInText(text, subject)?.header.from
  return from?.name || from?.address ? from : null
}

export type Line = { text: string; first: Node | null; last: Node | null }

/** An element's rendered text split into lines, each with its first and last node, so a header can be cut out at its lines. */
export function linesWithNodes(root: Element): Line[] {
  const lines: Line[] = []
  let line: Line = { text: '', first: null, last: null }
  // A line ends at a block edge if it has text, and at a <br> even when empty, since blank lines end a header.
  const end = (always = false) => {
    if (!always && !line.text.trim()) return
    lines.push(line)
    line = { text: '', first: null, last: null }
  }
  const walk = (node: Node) => {
    for (const child of node.childNodes) {
      const tag = (child as Element).localName
      if (child.nodeType === 3) {
        line.text += (child.nodeValue as string).replace(/\s+/g, ' ')
        if (line.text.trim()) line.first ??= child
        line.last = child
      } else if (child.nodeType !== 1 || /^(?:script|style|head|title)$/.test(tag)) continue
      else if (tag === 'br') {
        line.last = child
        end(true)
      } else {
        const block = BLOCK.test(tag)
        if (block) end()
        walk(child)
        if (block) end()
      }
    }
  }
  walk(root)
  end()
  return lines
}

/** The range of `root` a forward occupies: its container, or from its "Forwarded message" line (or Outlook's header) to the end. */
function forwardRange(root: Element, subject: string): Range | null {
  const doc = root.ownerDocument
  const range = doc.createRange()
  const walker = doc.createTreeWalker(root, 4)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (forwardedStart(node.data.trim(), LANGUAGES) < 0) continue
    const container = node.parentElement?.closest(CONTAINERS)
    if (container && container !== root && root.contains(container)) range.selectNode(container)
    else (range.setStartBefore(node), range.setEnd(root, root.childNodes.length))
    return range
  }
  if (!forwardSubject(subject)) return null
  const quote = quoteIn(root)
  if (!quote) return unmarkedRange(root, range)
  if (!runsToEnd(quote)) return (range.selectNode(quote), range)
  const before = quote.previousElementSibling
  range.setStartBefore(before?.matches('hr, #appendonsend') ? before : quote)
  range.setEnd(root, root.childNodes.length)
  return range
}

/** From the line that begins a header no container or rule marks (new Outlook's, at the top of a forward) to the end. */
function unmarkedRange(root: Element, range: Range): Range | null {
  const lines = linesWithNodes(root)
  const texts = lines.map((line) => line.text)
  const at = lines.findIndex((line, i) => line.first && beginsUnmarked(line.text.trim()) && headerIn(texts.slice(i)))
  if (at < 0) return null
  range.setStartBefore(outermost(lines[at].first!, root))
  range.setEnd(root, root.childNodes.length)
  return range
}

/** The outermost element below `root` that `node` begins, so a range starting there cuts none in two. */
function outermost(node: Node, root: Element): Node {
  const textBefore = (n: Node) => {
    for (let sibling = n.previousSibling; sibling; sibling = sibling.previousSibling) if (sibling.textContent?.trim()) return true
    return false
  }
  while (node.parentNode && node.parentNode !== root && !textBefore(node)) node = node.parentNode
  return node
}

/** Removes the blank lines and empty elements that a cut-off header leaves at the top of what follows. */
export function trimStart(element: Element) {
  for (let first = element.firstChild; first; first = element.firstChild) {
    const tag = first as Element
    const empty = first.nodeType === 3 ? !first.nodeValue?.trim() : first.nodeType !== 1 || tag.localName === 'br' || (!tag.textContent?.trim() && !tag.querySelector('img, table, hr'))
    if (!empty) return
    first.remove()
  }
}

/**
 * Replaces each forwarded mail in HTML (its header and container) with an element made by `card(header)`; the mail goes
 * into the card's `.dispatch-forwarded-body`, which is searched recursively for nested forwards. Returns whether a
 * forward was found.
 */
export function wrapForwards(root: Element, subject: string, card: (header: ForwardHeader) => Element, depth = 0): boolean {
  const range = depth < DEEPEST && forwardRange(root, subject)
  if (!range) return false
  const doc = root.ownerDocument
  const probe = doc.createElement('div')
  probe.append(range.cloneContents())
  const found = headerIn(linesWithNodes(probe).map((l) => l.text))
  if (!found) return false
  const mail = doc.createElement('div')
  mail.append(range.extractContents())
  const only = mail.firstElementChild
  if (only && mail.childNodes.length === 1 && only.matches(CONTAINERS)) only.replaceWith(...only.childNodes)
  const lines = linesWithNodes(mail)
  const cut = doc.createRange()
  cut.setStart(mail, 0)
  cut.setEndAfter(lines[(headerIn(lines.map((l) => l.text)) as { end: number }).end].last as Node)
  cut.deleteContents()
  trimStart(mail)
  const { end, ...header } = found
  const element = card(header)
  const body = element.querySelector('.dispatch-forwarded-body') as Element
  body.append(...mail.childNodes)
  range.insertNode(element)
  // Remove what the cut left of the element the header started in, e.g. an empty <p> when nothing came before it.
  const before = element.previousSibling as Element | null
  if (before?.nodeType === 1 && !before.textContent?.trim() && !before.querySelector('img, table, hr')) before.remove()
  wrapForwards(body, header.subject, card, depth + 1)
  return true
}
