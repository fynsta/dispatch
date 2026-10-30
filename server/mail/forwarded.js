import { wordsFor } from './languages.js'
import { QUOTES, TO_THE_END, forwardSubject, forwardedStart, outlookHeader, quoteIn } from './quoting.js'
import { VOCABULARY } from './vocabulary.js'

/*
 * The mail a forward passes on, found by the header its sender's app writes above it ("Forwarded message", then From,
 * Date, Subject and To), for the reader to show as a card of its own. The header is in the forwarder's language, which
 * need not be the mail's, so every language's labels are tried.
 */
const LANGUAGES = Object.keys(VOCABULARY)
const FIELD = /^([^:：<>@\n]{1,30}?)\s*[:：]\s*(.*)$/
// Where the forwarded mail is kept whole: Gmail's, Apple Mail's and Thunderbird's.
const CONTAINERS = `${QUOTES}, .moz-forward-container`
const BLOCK = /^(?:address|article|aside|blockquote|center|dd|div|dl|dt|figure|footer|h[1-6]|header|hr|li|ol|p|pre|section|table|tbody|thead|tfoot|tr|ul)$/
const DEEPEST = 8

/** Whether mail, as HTML or text, may forward another, to look no further in what can't. */
export const mayForward = (mail, subject = '') => forwardSubject(subject) || wordsFor('forward', LANGUAGES).test(mail)

/** Someone as a header writes them: `Anna <anna@x>`, Outlook's `Anna [mailto:anna@x]`, or an address alone. */
export function personIn(value) {
  const address = (value.match(/[<[](?:mailto:)?([^\s<>[\]]+@[^\s<>[\]]+)[>\]]/i)?.[1] ?? value.match(/[^\s<>"',;:[\]]+@[^\s<>"',;[\]]+/)?.[0])?.toLowerCase()
  const name = value.replace(/[<[][^<>[\]]*[>\]]/g, '').replace(/^["'\s]+|["'\s]+$/g, '')
  return { ...(name && name.toLowerCase() !== address && { name }), ...(address && { address }) }
}

/** Everyone in a field: split at the commas and semicolons outside quotes and brackets. */
const peopleIn = (value) => (value.match(/(?:"[^"]*"|<[^>]*>|\[[^\]]*\]|[^,;])+/g) ?? []).map((one) => personIn(one.trim())).filter((p) => p.name || p.address)

const says = (feature, field) => wordsFor(feature, LANGUAGES).test(`${field.label}: ${field.value || '-'}`)

/**
 * The header at the top of `lines`: past a "Forwarded message" line or a rule, labelled fields, one of them who it was
 * from. `end` is the index of its last field's line.
 */
export function headerIn(lines) {
  let at = 0
  const blank = () => {
    while (at < lines.length && !lines[at].trim()) at++
  }
  blank()
  if (at < lines.length && (forwardedStart(lines[at].trim(), LANGUAGES) >= 0 || /^-{3,}.*-{3,}$|^_{10,}$/.test(lines[at].trim()))) (at++, blank())
  const fields = []
  for (; at < lines.length; at++) {
    const line = lines[at].trim()
    const field = line.match(FIELD)
    if (field) fields.push({ label: field[1], value: field[2], line: at })
    // A long list of addresses wraps onto the next line.
    else if (fields.length && line.includes('@') && !/[:：]/.test(line)) Object.assign(fields.at(-1), { value: `${fields.at(-1).value} ${line}`, line: at })
    else break
  }
  if (fields.length < 2) return null
  const from = fields.find((f) => says('from', f)) ?? fields.find((f) => f.value.includes('@'))
  if (!from) return null
  const date = fields.find((f) => f !== from && says('sent', f))
  const subject = fields.find((f) => f !== from && says('subject', f))
  // The first other field is who it went to, wherever the app puts it: Gmail and Apple Mail after the subject, Outlook before.
  const to = fields.find((f) => f !== from && f !== date && f !== subject)
  return { from: personIn(from.value), date: date?.value ?? '', subject: subject?.value ?? '', to: to ? peopleIn(to.value) : [], end: fields.at(-1).line }
}

/**
 * Plain text split at the forward in it: `note`, what the forwarder wrote, `header`, and `text`, the mail passed on; null
 * without one. Outlook writes no "Forwarded message" line, so where the subject says it is a forward, its header alone will do.
 */
export function forwardInText(text, subject = '') {
  if (!mayForward(text, subject)) return null
  const lines = text.split(/\r?\n/)
  const forward = forwardSubject(subject)
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at].trim()
    const begins =
      forwardedStart(line, LANGUAGES) >= 0 ||
      (forward && (/^_{10,}$/.test(line) || (/^-{3,}/.test(line) && wordsFor('original', LANGUAGES).test(line)) || (FIELD.test(line) && wordsFor('from', LANGUAGES).test(line))))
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

/** What a forward shows first, for the list's line: what its forwarder wrote, else the mail it passes on, or one that passes on. */
export function shownFirst(text, subject = '') {
  for (let depth = 0; depth < DEEPEST; depth++) {
    const forward = forwardInText(text, subject)
    if (!forward) return text
    if (forward.note) return forward.note
    text = forward.text
    subject = forward.header.subject
  }
  return text
}

/** Whom the mail a forward passes on is from; null for mail that forwards none. */
export function originOf(text, subject = '') {
  const from = forwardInText(text, subject)?.header.from
  return from?.name || from?.address ? from : null
}

/** An element's text by lines, as it shows, each with the last node written in it, to cut a header off by. */
function linesOf(root) {
  const lines = []
  let line = { text: '', last: null }
  // A line ends at a block's edge if it has text, and at a <br> even without, as blank lines end a header.
  const end = (always = false) => {
    if (!always && !line.text.trim()) return
    lines.push(line)
    line = { text: '', last: null }
  }
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        line.text += child.nodeValue.replace(/\s+/g, ' ')
        line.last = child
      } else if (child.nodeType !== 1 || /^(?:script|style|head|title)$/.test(child.localName)) continue
      else if (child.localName === 'br') {
        line.last = child
        end(true)
      } else {
        const block = BLOCK.test(child.localName)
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

/** The part of `root` a forward takes up: its container, or from its "Forwarded message" line, or Outlook's header, to the end. */
function forwardRange(root, subject) {
  const doc = root.ownerDocument
  const range = doc.createRange()
  const walker = doc.createTreeWalker(root, 4)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (forwardedStart(node.nodeValue.trim(), LANGUAGES) < 0) continue
    const container = node.parentElement?.closest(CONTAINERS)
    if (container && container !== root && root.contains(container)) range.selectNode(container)
    else (range.setStartBefore(node), range.setEnd(root, root.childNodes.length))
    return range
  }
  const quote = forwardSubject(subject) && quoteIn(root)
  if (!quote) return null
  if (!quote.matches(TO_THE_END) && !outlookHeader(quote)) return (range.selectNode(quote), range)
  const before = quote.previousElementSibling
  range.setStartBefore(before?.matches('hr, #appendonsend') ? before : quote)
  range.setEnd(root, root.childNodes.length)
  return range
}

/** Takes the blank lines and empty elements a cut-off header leaves from the top of what follows it. */
function trimStart(element) {
  for (let first = element.firstChild; first; first = element.firstChild) {
    const empty = first.nodeType === 3 ? !first.nodeValue.trim() : first.nodeType !== 1 || first.localName === 'br' || (!first.textContent.trim() && !first.querySelector('img, table, hr'))
    if (!empty) return
    first.remove()
  }
}

/**
 * Each mail a forward passes on in HTML mail, put in an element of its own in place of its header and container:
 * `card(header)` makes it, and the mail goes in its `.dispatch-forwarded-body`, where a forward it passes on is found
 * in turn. Says whether there was one.
 */
export function wrapForwards(root, subject, card, depth = 0) {
  const range = depth < DEEPEST && forwardRange(root, subject)
  if (!range) return false
  const doc = root.ownerDocument
  const probe = doc.createElement('div')
  probe.append(range.cloneContents())
  const found = headerIn(linesOf(probe).map((l) => l.text))
  if (!found) return false
  const mail = doc.createElement('div')
  mail.append(range.extractContents())
  const only = mail.firstElementChild
  if (only && mail.childNodes.length === 1 && only.matches(CONTAINERS)) only.replaceWith(...only.childNodes)
  const lines = linesOf(mail)
  const cut = doc.createRange()
  cut.setStart(mail, 0)
  cut.setEndAfter(lines[headerIn(lines.map((l) => l.text)).end].last)
  cut.deleteContents()
  trimStart(mail)
  const { end, ...header } = found
  const element = card(header)
  const body = element.querySelector('.dispatch-forwarded-body')
  body.append(...mail.childNodes)
  range.insertNode(element)
  // What the cut left of the element the header began in, as an empty <p> when nothing came before it.
  const before = element.previousSibling
  if (before?.nodeType === 1 && !before.textContent.trim() && !before.querySelector('img, table, hr')) before.remove()
  wrapForwards(body, header.subject, card, depth + 1)
  return true
}
