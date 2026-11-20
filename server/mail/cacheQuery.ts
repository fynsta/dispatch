// Translates a search query (words, phrases, operators) into SQL over the cache's full-text index and columns.
import { fold as folded, variants } from '../text/fold.ts'
import { bracketed } from '../text/addresses.ts'
import { ago, clauses, day, type Token } from '../query.ts'

export type Condition = { sql: string; params: (string | number)[] }

// Text is compared in fold.ts's folded form because SQL's LIKE and lower() only fold ASCII.
export const like = (value: string) => `%${folded(value).replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/** SQL condition on `messages` for a query, ignoring its `in:` terms: AND across groups, OR within a group. */
export function matching(text: string, now: Date, own: string[] = []): Condition {
  const groups = clauses(text).map((group) => {
    const conditions = group.map((token) => {
      const condition = term(token, now, own) ?? words(token.raw.replace(/^-/, ''), !token.raw.startsWith('"') && !token.raw.startsWith('-"'))
      return token.negated ? { ...condition, sql: `NOT (${condition.sql})` } : condition
    })
    return { sql: `(${conditions.map((c) => c.sql).join(' OR ')})`, params: conditions.flatMap((c) => c.params) }
  })
  return { sql: groups.map((g) => g.sql).join(' AND ') || '1', params: groups.flatMap((g) => g.params) }
}

/** SQL for folded text `expression` containing `value`, or its ae/oe/ue transliteration variants. */
const likeAny: (expression: string, value: string) => Condition = (expression, value): Condition => {
  const found = variants(value).map((v) => like(v))
  return { sql: `(${found.map(() => `${expression} LIKE ? ESCAPE '\\'`).join(' OR ')})`, params: found }
}

/** SQL for `column`, folded, containing `value` or one of its transliteration variants. */
export const contains: (column: string, value: string) => Condition = (column, value): Condition => likeAny(`fold(${column})`, value)

/**
 * The FTS5 query for words or a phrase, over an index of folded text. Each word is quoted so none is read as FTS syntax;
 * with `prefix` each matches as a prefix. Null for text of only punctuation.
 */
export function ftsQuery(text: string, prefix: boolean) {
  const lists = variants(text.replace(/^"|"$/g, '')).map((v) => v.match(/[\p{L}\p{N}]+/gu) ?? [])
  if (!lists[0].length) return null
  const found = lists.map((list) => (prefix ? list.map((w: string) => `"${w}"*`).join(' ') : `"${list.join(' ')}"`))
  return found.length > 1 ? found.map((f) => `(${f})`).join(' OR ') : found[0]
}

/** FTS5 match for words or a phrase (see ftsQuery); text of only punctuation matches nothing. */
function words(text: string, prefix: boolean): Condition {
  const match = ftsQuery(text, prefix)
  return match ? { sql: 'rowid IN (SELECT rowid FROM text WHERE text MATCH ?)', params: [match] } : { sql: '0', params: [] }
}

/**
 * Matches people in the given address `columns`: anyone with `value` in their name or address; for `me`, any of the
 * account's addresses `own` as a whole address.
 */
function whom(columns: string[], value: string, own: string[]): Condition {
  const values = value.toLowerCase() === 'me' && own.length ? own.map((address) => `<${address}>`) : [value]
  const likes = values.flatMap((v) => variants(v).map(like))
  return { sql: `(${columns.flatMap((column) => likes.map(() => `fold(${column}) LIKE ? ESCAPE '\\'`)).join(' OR ')})`, params: columns.flatMap(() => likes) }
}

/** SQL for one query.ts token, or null when it isn't a recognized term (it is then searched as words). `own` is what `me` means. */
function term({ key, value, raw }: Token, now: Date, own: string[] = []): Condition | null {
  if (!value) return null
  switch (key) {
    case null:
      return words(value, !raw.replace(/^-/, '').startsWith('"'))
    case 'from':
      return whom(['from_text'], value, own)
    case 'cc':
      return whom(['cc_text'], value, own)
    case 'bcc':
      return whom(['bcc_text'], value, own)
    case 'subject':
      return contains('subject', value)
    // `to:` also matches Cc and Bcc, like Gmail.
    case 'to':
      return whom(['to_text', 'cc_text', 'bcc_text'], value, own)
    // Mail with someone: from, to or cc them.
    case 'with':
      return whom(['from_text', 'to_text', 'cc_text'], value, own)
    // Labels match folder paths case-insensitively; like Gmail, `-` also matches `/` or a space.
    case 'label':
      return {
        sql: "EXISTS (SELECT 1 FROM json_each(messages.labels) WHERE fold(value) = ? OR replace(replace(fold(value), '/', '-'), ' ', '-') = ?)",
        params: [folded(value), folded(value).replace(/[\s/]/g, '-')],
      }
    // Attachment name or part of it (filename:pdf finds PDFs).
    case 'filename': {
      const name = likeAny("fold(json_extract(value, '$.name'))", value)
      return { sql: `EXISTS (SELECT 1 FROM json_each(messages.files) WHERE ${name.sql})`, params: name.params }
    }
    case 'has':
      return /^attachments?$/i.test(value) ? { sql: 'attachment = 1', params: [] } : null
    // Gmail's operator: the message with that Message-ID, with or without angle brackets. `IS` rather than `=` so a
    // message without a Message-ID counts as not matching instead of yielding NULL (which `-rfc822msgid:` would drop).
    case 'rfc822msgid':
      return { sql: 'message_id IS ?', params: [bracketed(value)] }
    case 'is': {
      const flags: Record<string, string> = { unread: 'seen = 0', read: 'seen = 1', starred: 'starred = 1', flagged: 'starred = 1', bulk: 'bulk = 1' }
      const flag = flags[value.toLowerCase()]
      return flag ? { sql: flag, params: [] } : null
    }
  }
  return dated({ key, value }, now)
}

/** SQL on a `date` column for before:, after:, since:, older_than: and newer_than:; null for any other term or a date it can't read. */
export function dated({ key, value }: Pick<Token, 'key' | 'value'>, now: Date): Condition | null {
  const date = key === 'before' || key === 'after' || key === 'since' ? day(value) : key === 'older_than' || key === 'newer_than' ? ago(value, now) : null
  return date && { sql: key === 'before' || key === 'older_than' ? 'date < ?' : 'date >= ?', params: [date.toISOString()] }
}
