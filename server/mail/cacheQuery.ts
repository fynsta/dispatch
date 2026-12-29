import { fold as folded, foldedWords, variants } from '../text/fold.ts'
import { bracketed } from '../text/addresses.ts'
import { asksForFiles, clauses, dateLimit, flagOf, gmailLabel, isMe, isPeopleKey, PEOPLE_HEADERS, type Token } from '../query.ts'

export type Condition = { sql: string; params: (string | number)[] }

export const ALWAYS: Condition = { sql: '1', params: [] }

export const NEVER: Condition = { sql: '0', params: [] }

export const like = (value: string) => `%${folded(value).replace(/[\\%_]/g, (c) => `\\${c}`)}%`

// SQLite refuses expressions over 1000 deep, and reads `a AND b AND c` as `(a AND b) AND c`, a level for each.
function joinedInHalves(sqls: string[], by: 'AND' | 'OR'): string {
  if (sqls.length === 1) return sqls[0]
  const half = Math.ceil(sqls.length / 2)
  return `(${joinedInHalves(sqls.slice(0, half), by)} ${by} ${joinedInHalves(sqls.slice(half), by)})`
}

const joined = (conditions: Condition[], by: 'AND' | 'OR'): Condition => ({
  sql: `(${joinedInHalves(conditions.map((c) => c.sql), by)})`,
  params: conditions.flatMap((c) => c.params),
})

export const allOf = (conditions: Condition[]) => (conditions.length ? joined(conditions, 'AND') : ALWAYS)

export const anyOf = (conditions: Condition[]) => (conditions.length ? joined(conditions, 'OR') : NEVER)

export const not = ({ sql, params }: Condition): Condition => ({ sql: `NOT (${sql})`, params })

export const matchingBy = (groups: Token[][], term: (token: Token) => Condition) =>
  allOf(groups.map((group) => anyOf(group.map((token) => (token.negated ? not(term(token)) : term(token))))))

export const matching = (text: string, now: Date, own: string[] = []): Condition => matchingBy(clauses(text), (token) => term(token, now, own) ?? words(token.raw))

export function containsAny(columns: string[], values: string[]): Condition {
  const likes = values.flatMap((v) => variants(v).map(like))
  return { sql: `(${columns.flatMap((column) => likes.map(() => `fold(${column}) LIKE ? ESCAPE '\\'`)).join(' OR ')})`, params: columns.flatMap(() => likes) }
}

export const contains = (column: string, value: string): Condition => containsAny([column], [value])

export function fullTextMatch(raw: string) {
  const typed = raw.replace(/^-/, '')
  const lists = variants(typed.replace(/^"|"$/g, '')).map(foldedWords)
  if (!lists[0].length) return null
  const isPhrase = typed.startsWith('"')
  const found = lists.map((words) => (isPhrase ? `"${words.join(' ')}"` : words.map((word) => `"${word}"*`).join(' ')))
  return found.length > 1 ? found.map((f) => `(${f})`).join(' OR ') : found[0]
}

export const fullTextIn = (table: string, key: string) => (raw: string): Condition => {
  const match = fullTextMatch(raw)
  return match ? { sql: `${key} IN (SELECT rowid FROM ${table} WHERE ${table} MATCH ?)`, params: [match] } : NEVER
}

const inMessage = fullTextIn('text', 'rowid')
const inFile = fullTextIn('file_words', 'id')

function words(raw: string): Condition {
  const { sql, params } = inFile(raw)
  return anyOf([inMessage(raw), { sql: `rowid IN (SELECT rowid FROM messages WHERE file_text <> '' AND file_text IN (SELECT source FROM file_texts WHERE ${sql}))`, params }])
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
        params: [folded(value), gmailLabel(folded(value))],
      }
    case 'filename': {
      const name = contains("json_extract(value, '$.name')", value)
      return { sql: `EXISTS (SELECT 1 FROM json_each(messages.files) WHERE ${name.sql})`, params: name.params }
    }
    case 'has':
      return asksForFiles(value) ? { sql: 'attachment = 1', params: [] } : null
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

export function dated(token: Pick<Token, 'key' | 'value'>, now: Date): Condition | null {
  const limit = dateLimit(token, now)
  return limit && { sql: limit.before ? 'date < ?' : 'date >= ?', params: [limit.date.toISOString()] }
}
