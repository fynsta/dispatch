// A search as the copy of mail reads it: the words, phrases and operators of a query as SQL over the index and the columns.
import { fold as folded, variants } from '../fold.ts'
import { ago, clauses, day } from './query.ts'

export type Condition = { sql: string; params: string[] }

// Text is compared as fold.js folds it; SQL's LIKE and lower() fold only ASCII.
export const like = (value: string) => `%${folded(value).replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/**
 * The messages a query finds, without its `in:` terms, as SQL on `messages`: every group of its terms, each of them one that OR joins.
 */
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

/**
 * SQL for `expression` (folded text) holding `value`, or what ae, oe and ue stand for in it.
 */
export const likeAny: (expression: string, value: string) => Condition = (expression, value): Condition => {
  const found = variants(value).map((v) => like(v))
  return { sql: `(${found.map(() => `${expression} LIKE ? ESCAPE '\\'`).join(' OR ')})`, params: found }
}

export const contains: (column: string, value: string) => Condition = (column, value): Condition => likeAny(`fold(${column})`, value)

/**
 * Words, or a phrase, as FTS5 reads them: each quoted, so that nothing in them is FTS syntax; with `prefix` each may go on.
 */
export function words(text: string, prefix: boolean): Condition {
  // The index holds folded text, so what is looked for is folded as it was, and again as typed with ae, oe and ue for ä, ö and ü.
  const lists = variants(text.replace(/^"|"$/g, '')).map((v) => v.match(/[\p{L}\p{N}]+/gu) ?? [])
  // Nothing to look for, as in a query of punctuation, finds nothing.
  if (!lists[0].length) return { sql: '0', params: [] }
  const found = lists.map((list) => (prefix ? list.map((w: string) => `"${w}"*`).join(' ') : `"${list.join(' ')}"`))
  const match = found.length > 1 ? found.map((f) => `(${f})`).join(' OR ') : found[0]
  return { sql: 'rowid IN (SELECT rowid FROM text WHERE text MATCH ?)', params: [match] }
}

/**
 * Whom a message is from or to, in its `columns`, as from: and to: name them: anyone with `value` in their name or address,
 * or for `me` one of the account's addresses `own`, by the whole address.
 */
export function whom(columns: string[], value: string, own: string[]): Condition {
  const values = value.toLowerCase() === 'me' && own.length ? own.map((address) => `<${address}>`) : [value]
  const likes = values.flatMap((v) => variants(v).map(like))
  return { sql: `(${columns.flatMap((column) => likes.map(() => `fold(${column}) LIKE ? ESCAPE '\\'`)).join(' OR ')})`, params: columns.flatMap(() => likes) }
}

/**
 * One of query.js's terms as SQL, or null for one that is not a term (then it is searched for as words); `own` the account's addresses, which `me` means.
 */
export function term({ key, value, raw }: import('./query.ts').Token, now: Date, own: string[] = []): Condition | null {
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
    // As in Gmail, whom a message is to includes its Cc and Bcc.
    case 'to':
      return whom(['to_text', 'cc_text', 'bcc_text'], value, own)
    // Mail with someone: from them, or to or copied to them.
    case 'with':
      return whom(['from_text', 'to_text', 'cc_text'], value, own)
    // Gmail's labels, by their folders' paths, whatever their case; as in Gmail, a - may stand for a / or a space.
    case 'label':
      return {
        sql: "EXISTS (SELECT 1 FROM json_each(messages.labels) WHERE fold(value) = ? OR replace(replace(fold(value), '/', '-'), ' ', '-') = ?)",
        params: [folded(value), folded(value).replace(/[\s/]/g, '-')],
      }
    // An attachment by its name, or part of it, as filename:pdf finds PDFs.
    case 'filename': {
      const name = likeAny("fold(json_extract(value, '$.name'))", value)
      return { sql: `EXISTS (SELECT 1 FROM json_each(messages.files) WHERE ${name.sql})`, params: name.params }
    }
    case 'has':
      return /^attachments?$/i.test(value) ? { sql: 'attachment = 1', params: [] } : null
    // Gmail's own: the message with that Message-ID, with or without its angle brackets. IS, so that a message without
    // one is not it, rather than neither it nor not it.
    case 'rfc822msgid':
      return { sql: 'message_id IS ?', params: [`<${value.replace(/^<|>$/g, '')}>`] }
    case 'is': {
      const flags: Record<string, string> = { unread: 'seen = 0', read: 'seen = 1', starred: 'starred = 1', flagged: 'starred = 1', bulk: 'bulk = 1' }
      const flag = flags[value.toLowerCase()]
      return flag ? { sql: flag, params: [] } : null
    }
    case 'before':
    case 'after':
    case 'since': {
      const date = day(value)
      return date && { sql: key === 'before' ? 'date < ?' : 'date >= ?', params: [date.toISOString()] }
    }
    case 'older_than':
    case 'newer_than': {
      const date = ago(value, now)
      return date && { sql: key === 'older_than' ? 'date < ?' : 'date >= ?', params: [date.toISOString()] }
    }
  }
  return null
}
