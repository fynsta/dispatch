// Real mail turned into test fixtures (test/codes/, test/flights/, test/hotels/), with what would say whose it was swapped.
//
//   node scripts/mail-fixtures.mjs <cases.json> <out dir> --names <names.json> [--db <copy of Cache/mail.db>]
//
// Each case is { name, id } for a message in a copy of the cache (sqlite3 "file:mail.db?mode=ro" ".backup copy.db"), or
// { name, file } for a JSON file with its { subject, text, html }, plus what the test expects of it, which is written
// beside: `code`, the one-time code as the mail shows it (or null), is swapped like the rest and kept where the code goes.
// names.json is [["Real Name", "Other Name"], …], the user's names, address and those of people writing, kept out of the
// repository. Addresses, links, digits (but years and counts of two) and identifiers of capitals with digits take others
// of their shape; the HTML keeps its markup and how it sets text out (styles, classes, alignment, sizes), not its links.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { parseHTML } from 'linkedom'
import { escapeRegExp } from '../server/text/patterns.ts'

// Attributes that point elsewhere, track or script; the rest, how the mail sets its text out, stays.
const DROPPED = /^(?:href|src|srcset|background|action|ping|on\w+|data-[\w-]*|xmlns(?::\w+)?)$/i
// Attributes that hold words a reader sees, swapped as the text is.
const WORDS = /^(?:alt|title|aria-label|placeholder|value|content)$/i
// What codes.ts reads of a mail's HTML; the bookings' parsers read all of it.
const CODES_READ = 60_000
const TEXT = 8000

/** Bytes from `seed`, the same each time, so a fixture written again comes out the same. */
function bytes(seed) {
  let hash = createHash('sha256').update(seed).digest()
  let i = 0
  return () => {
    if (i >= hash.length) (hash = createHash('sha256').update(hash).digest()), (i = 0)
    return hash[i++]
  }
}

/** A function that swaps what says whose a text is, the same way for the same thing, and the code `code` became. */
export function anonymizer(seed, names, code = null) {
  const next = bytes(seed)
  const digit = () => String(next() % 10)
  const capital = () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[next() % 24]
  const swap = (s) => s.replace(/[0-9]/g, digit).replace(/[A-Z]/g, capital).replace(/[a-z]/g, () => capital().toLowerCase())
  const seen = new Map()
  const once = (s, make) => {
    if (!seen.has(s)) seen.set(s, make(s))
    return seen.get(s)
  }
  const replacements = names.map(([from, to]) => [new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(from)}(?![\\p{L}\\p{N}])`, 'giu'), to])
  const fake = code && swap(code)
  // The code as the mail may show it, with spaces or hyphens between its characters.
  const shown = code && new RegExp([...code.replace(/[ -]/g, '')].map(escape).join('[ -]?'), 'g')
  const rest = (s) => {
    for (const [from, to] of replacements) s = s.replace(from, to)
    s = s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, 'alex@example.com')
    // Links, with a scheme in any case or none ("www.…", "zoom.us/j/…"), go to example.com.
    s = s.replace(/(?:https?:\/\/|www\.|(?<![\w@.-])[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\/)[^\s<>"')\]]*/giu, (m) =>
      `https://example.com/${once(m.replace(/\D/g, '').slice(0, 12), swap)}`,
    )
    s = s.replace(/(?<![\p{L}\p{N}])(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,12}(?![\p{L}\p{N}])/gu, (m) => once(m, swap))
    return s.replace(/\d+/g, (m) => (m.length <= 2 || /^(?:19[5-9]\d|20[0-3]\d)$/.test(m) ? m : once(m, swap)))
  }
  const placed = (s) => {
    let at = 0
    const chars = fake.replace(/[ -]/g, '')
    return s.replace(/[^ -]/g, () => chars[at++])
  }
  const text = (s) => {
    if (!s || !shown) return s && rest(s)
    const found = s.match(shown) ?? []
    return s
      .split(shown)
      .map((part, i) => rest(part) + (i < found.length ? placed(found[i]) : ''))
      .join('')
  }
  return { text, code: fake && fake.replace(/[ -]/g, '') }
}


/** The HTML with its words swapped by `text`, without its links, scripts and comments. */
export function cleanHtml(html, text) {
  const { document } = parseHTML(html)
  for (const el of document.querySelectorAll('script, noscript, link, meta, base')) el.remove()
  for (const el of document.querySelectorAll('style')) el.textContent = el.textContent.replace(/url\([^)]*\)/gi, 'url()')
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 8) child.remove()
      else if (child.nodeType === 3) child.textContent = text(child.textContent)
      else if (child.nodeType === 1) {
        for (const { name, value } of [...child.attributes]) {
          if (DROPPED.test(name)) child.removeAttribute(name)
          else if (name === 'style') child.setAttribute(name, value.replace(/url\([^)]*\)/gi, 'url()'))
          else if (WORDS.test(name)) child.setAttribute(name, text(value))
        }
        if (child.tagName !== 'STYLE') walk(child)
      }
    }
  }
  walk(document)
  return document.toString().replace(/\n\s*\n+/g, '\n').replace(/[ \t]{2,}/g, ' ')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { names: { type: 'string' }, db: { type: 'string' } } })
  const [casesFile, out] = positionals
  if (!casesFile || !out || !values.names) throw new Error('node scripts/mail-fixtures.mjs <cases.json> <out dir> --names <names.json> [--db <cache copy>]')
  const names = JSON.parse(readFileSync(values.names, 'utf8'))
  const db = values.db && new DatabaseSync(values.db, { readOnly: true })
  mkdirSync(out, { recursive: true })
  for (const { name, id, file, ...expected } of JSON.parse(readFileSync(casesFile, 'utf8'))) {
    let mail
    if (file) mail = JSON.parse(readFileSync(file, 'utf8'))
    else {
      const row = db.prepare('SELECT subject, body, html FROM messages WHERE rowid = ?').get(id)
      mail = { subject: row.subject, text: row.body, html: row.html?.length ? gunzipSync(row.html).toString('utf8') : '' }
    }
    const { text, code } = anonymizer(`${name}:${id ?? file}`, names, expected.code ?? null)
    const fixture = { subject: text(mail.subject ?? ''), ...expected, ...('code' in expected && { code }) }
    if (mail.text) fixture.text = text(mail.text.slice(0, TEXT))
    writeFileSync(`${out}/${name}.json`, `${JSON.stringify(fixture, null, 2)}\n`)
    const read = 'code' in expected ? mail.html?.slice(0, CODES_READ) : mail.html
    if (read) writeFileSync(`${out}/${name}.html`, `${cleanHtml(read, text)}\n`)
  }
}
