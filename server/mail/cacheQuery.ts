import { fold as folded, variants } from '../text/fold.ts'
import { bracketed } from '../text/addresses.ts'
import { ago, clauses, day, flagOf, isMe, isPeopleKey, PEOPLE_HEADERS, type Token } from '../query.ts'

export type Condition = { sql: string; params: (string | number)[] }

export const ALWAYS: Condition = { sql: '1', params: [] }

export const NEVER: Condition = { sql: '0', params: [] }

export const like = (value: string) => `%${folded(value).replace(/[\\%_]/g, (c) => `\\${c}`)}%`

export function matchingBy(groups: Token[][], term: (token: Token) => Condition): Condition {
  const each = groups.map((group) => {
    const conditions = group.map((token) => {
      const condition = term(token)
      return token.negated ? { ...condition, sql: `NOT (${condition.sql})` } : condition
    })
    return { sql: `(${conditions.map((c) => c.sql).join(' OR ')})`, params: conditions.flatMap((c) => c.params) }
  })
  return { sql: each.map((g) => g.sql).join(' AND ') || ALWAYS.sql, params: each.flatMap((g) => g.params) }
}

export const matching = (text: string, now: Date, own: string[] = []): Condition => matchingBy(clauses(text), (token) => term(token, now, own) ?? words(token.raw))

export function containsAny(columns: string[], values: string[]): Condition {
  const likes = values.flatMap((v) => variants(v).map(like))
  return { sql: `(${columns.flatMap((column) => likes.map(() => `fold(${column}) LIKE ? ESCAPE '\\'`)).join(' OR ')})`, params: columns.flatMap(() => likes) }
}

export const contains = (column: string, value: string): Condition => containsAny([column], [value])

export function ftsQuery(text: string, prefix: boolean) {
  const lists = variants(text.replace(/^"|"$/g, '')).map((v) => v.match(/[\p{L}\p{N}]+/gu) ?? [])
  if (!lists[0].length) return null
  const found = lists.map((list) => (prefix ? list.map((w: string) => `"${w}"*`).join(' ') : `"${list.join(' ')}"`))
  return found.length > 1 ? found.map((f) => `(${f})`).join(' OR ') : found[0]
}

export function fullTextMatch(raw: string) {
  const typed = raw.replace(/^-/, '')
  return ftsQuery(typed, !typed.startsWith('"'))
}

export const fullTextIn = (table: string, key: string) => (raw: string): Condition => {
  const match = fullTextMatch(raw)
  return match ? { sql: `${key} IN (SELECT rowid FROM ${table} WHERE ${table} MATCH ?)`, params: [match] } : NEVER
}

const inMessage = fullTextIn('text', 'rowid')
const inFile = fullTextIn('file_words', 'id')

function words(raw: string): Condition {
  const [message, file] = [inMessage(raw), inFile(raw)]
  return {
    sql: `(${message.sql} OR rowid IN (SELECT rowid FROM messages WHERE file_text <> '' AND file_text IN (SELECT source FROM file_texts WHERE ${file.sql})))`,
    params: [...message.params, ...file.params],
  }
}

const whom = (headers: readonly string[], value: string, own: string[]): Condition =>
  containsAny(
    headers.map((header) => `${header}_text`),
    isMe(value) && own.length ? own.map((address) => `<${address}>`) : [value],
  )

function term({ key, value }: Token, now: Date, own: string[] = []): Condition | null {
  if (!value) return null
  if (isPeopleKey(key)) return whom(PEOPLE_HEADERS[key], value, own)
  switch (key) {
    case 'subject':
      return contains('subject', value)
    case 'label':
      return {
        sql: "EXISTS (SELECT 1 FROM json_each(messages.labels) WHERE fold(value) = ? OR replace(replace(fold(value), '/', '-'), ' ', '-') = ?)",
        params: [folded(value), folded(value).replace(/[\s/]/g, '-')],
      }
    case 'filename': {
      const name = contains("json_extract(value, '$.name')", value)
      return { sql: `EXISTS (SELECT 1 FROM json_each(messages.files) WHERE ${name.sql})`, params: name.params }
    }
    case 'has':
      return /^attachments?$/i.test(value) ? { sql: 'attachment = 1', params: [] } : null
    // `IS` rather than `=`: a message without a Message-ID then doesn't match instead of yielding NULL, which `-rfc822msgid:` would drop.
    case 'rfc822msgid':
      return { sql: 'message_id IS ?', params: [bracketed(value)] }
    case 'is': {
      const flag = flagOf(value)
      return flag ? { sql: `${flag.field} = ?`, params: [flag.value ? 1 : 0] } : null
    }
  }
  return dated({ key, value }, now)
}

export function dated({ key, value }: Pick<Token, 'key' | 'value'>, now: Date): Condition | null {
  const date = key === 'before' || key === 'after' || key === 'since' ? day(value) : key === 'older_than' || key === 'newer_than' ? ago(value, now) : null
  return date && { sql: key === 'before' || key === 'older_than' ? 'date < ?' : 'date >= ?', params: [date.toISOString()] }
}
