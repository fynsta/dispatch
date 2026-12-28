import type { Person } from '../api/person.ts'
import { isAddress, nameOf, personIn, typedRecipients } from '../text/addresses.ts'
import { LANGUAGES, wordsFor } from '../text/languages.ts'
import { QUOTES, RULE_LINE, forwardedStart, isBlank, linesWithNodes, outermost, quoteIn, runsToEnd } from './quoting.ts'
import { forwardSubject } from './subjects.ts'

const FIELD = /^([^:：<>@\n]{1,30}?)\s*[:：]\s*(.*)$/
const CONTAINERS = `${QUOTES}, .moz-forward-container`
const DEEPEST = 8

export type ForwardHeader = { from: Person; date: string; subject: string; to: Person[]; cc: Person[] }
type Field = { label: string; value: string; line: number }

export const mayForward = (mail: string, subject = ''): boolean => forwardSubject(subject) || wordsFor('forward', LANGUAGES).test(mail)

export function writtenPerson(value: string): Person {
  const { name, address } = personIn(value)
  if (isAddress(address)) return { ...(name && { name }), address }
  const named = nameOf(value)
  return named ? { name: named } : {}
}

const peopleListed = (value: string): Person[] =>
  typedRecipients(value.replace(/\[mailto:([^\]]*)\]/gi, '<$1>'))
    .map(writtenPerson)
    .filter((p) => p.name || p.address)

const continues = (line: string, next: string) =>
  line.includes('@') ? !/[:：]/.test(line) : !!line && FIELD.test(next) && !wordsFor('from', LANGUAGES).test(next)

const labelIs = (feature: string, field: Field) => wordsFor(feature, LANGUAGES).test(`${field.label}: ${field.value || '-'}`)

export function quotedHeaderIn(lines: string[]): (ForwardHeader & { end: number }) | null {
  let at = 0
  const blank = () => {
    while (at < lines.length && !lines[at].trim()) at++
  }
  blank()
  if (at < lines.length && (forwardedStart(lines[at].trim(), LANGUAGES) >= 0 || RULE_LINE.test(lines[at].trim()))) (at++, blank())
  const fields: Field[] = []
  for (; at < lines.length; at++) {
    const line = lines[at].trim()
    const field = line.match(FIELD)
    if (field) fields.push({ label: field[1], value: field[2], line: at })
    else if (fields.length && continues(line, lines[at + 1]?.trim() ?? '')) Object.assign(fields.at(-1)!, { value: `${fields.at(-1)!.value} ${line}`, line: at })
    else break
  }
  if (fields.length < 2) return null
  const from = fields.find((f) => labelIs('from', f)) ?? fields.find((f) => f.value.includes('@'))
  if (!from) return null
  const date = fields.find((f) => f !== from && labelIs('sent', f))
  const subject = fields.find((f) => f !== from && labelIs('subject', f))
  const cc = fields.find((f) => f !== from && labelIs('cc', f))
  const to = fields.find((f) => f !== from && !['sent', 'subject', 'cc'].some((other) => labelIs(other, f)))
  return {
    from: writtenPerson(from.value),
    date: date?.value ?? '',
    subject: subject?.value ?? '',
    to: to ? peopleListed(to.value) : [],
    cc: cc ? peopleListed(cc.value) : [],
    end: fields.at(-1)!.line,
  }
}

const beginsUnmarked = (line: string) =>
  /^_{10,}$|^-{10,}$/.test(line) || (/^-{3,}/.test(line) && wordsFor('original', LANGUAGES).test(line)) || (FIELD.test(line) && wordsFor('from', LANGUAGES).test(line))

function unmarkedHeaderIn(lines: string[]) {
  const found = quotedHeaderIn(lines)
  return found?.date ? found : null
}

export function forwardInText(
  text: string,
  subject = '',
): { note: string; header: ForwardHeader; text: string } | null {
  if (!mayForward(text, subject)) return null
  const lines = text.split(/\r?\n/)
  const forward = forwardSubject(subject)
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at].trim()
    const found = forwardedStart(line, LANGUAGES) >= 0 ? quotedHeaderIn(lines.slice(at)) : forward && beginsUnmarked(line) && unmarkedHeaderIn(lines.slice(at))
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

export function originOf(text: string, subject = ''): Person | null {
  const from = forwardInText(text, subject)?.header.from
  return from?.name || from?.address ? from : null
}

function forwardRange(root: Element, subject: string): Range | null {
  const doc = root.ownerDocument
  const range = doc.createRange()
  const walker = doc.createTreeWalker(root, 4)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (forwardedStart(node.data.trim(), LANGUAGES) < 0) continue
    const container = node.parentElement?.closest(CONTAINERS)
    const within = container && container !== root && root.contains(container) ? container : null
    if (within && !textBefore(node, within)) range.selectNode(within)
    else (range.setStartBefore(node), range.setEnd(within ?? root, (within ?? root).childNodes.length))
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

function textBefore(node: Node, container: Element): boolean {
  const before = container.ownerDocument.createRange()
  before.setStart(container, 0)
  before.setEndBefore(node)
  return !!before.toString().trim()
}

function unmarkedRange(root: Element, range: Range): Range | null {
  const lines = linesWithNodes(root)
  const texts = lines.map((line) => line.text)
  const at = lines.findIndex((line, i) => line.first && beginsUnmarked(line.text.trim()) && unmarkedHeaderIn(texts.slice(i)))
  if (at < 0) return null
  range.setStartBefore(outermost(lines[at].first!, root))
  range.setEnd(root, root.childNodes.length)
  return range
}

export function trimStart(element: Element) {
  for (let first = element.firstChild; first && isBlank(first); first = element.firstChild) first.remove()
}

export function wrapForwards(root: Element, subject: string, card: (header: ForwardHeader) => Element, depth = 0): boolean {
  const range = depth < DEEPEST && forwardRange(root, subject)
  if (!range) return false
  const doc = root.ownerDocument
  const probe = doc.createElement('div')
  probe.append(range.cloneContents())
  const found = quotedHeaderIn(linesWithNodes(probe).map((l) => l.text))
  if (!found) return false
  const mail = doc.createElement('div')
  mail.append(range.extractContents())
  const only = mail.firstElementChild
  if (only && mail.childNodes.length === 1 && only.matches(CONTAINERS)) only.replaceWith(...only.childNodes)
  const lines = linesWithNodes(mail)
  const cut = doc.createRange()
  cut.setStart(mail, 0)
  cut.setEndAfter(lines[(quotedHeaderIn(lines.map((l) => l.text)) as { end: number }).end].last as Node)
  cut.deleteContents()
  trimStart(mail)
  const { end, ...header } = found
  const element = card(header)
  const body = element.querySelector('.dispatch-forwarded-body') as Element
  body.append(...mail.childNodes)
  range.insertNode(element)
  const before = element.previousSibling as Element | null
  if (before?.nodeType === 1 && isBlank(before)) before.remove()
  wrapForwards(body, header.subject, card, depth + 1)
  return true
}
