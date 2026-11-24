import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { parseHTML } from 'linkedom'
import { escapeRegExp } from '../server/text/patterns.ts'

const DROPPED = /^(?:href|src|srcset|background|action|ping|on\w+|data-[\w-]*|xmlns(?::\w+)?)$/i
const WORDS = /^(?:alt|title|aria-label|placeholder|value|content)$/i
const CODES_READ = 60_000
const TEXT = 8000

function bytes(seed) {
  let hash = createHash('sha256').update(seed).digest()
  let i = 0
  return () => {
    if (i >= hash.length) (hash = createHash('sha256').update(hash).digest()), (i = 0)
    return hash[i++]
  }
}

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
  const shown = code && new RegExp([...code.replace(/[ -]/g, '')].map(escape).join('[ -]?'), 'g')
  const rest = (s) => {
    for (const [from, to] of replacements) s = s.replace(from, to)
    s = s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, 'alex@example.com')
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

if (import.meta.main) {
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
