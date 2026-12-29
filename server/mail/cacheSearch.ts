import { foldedWords } from '../text/fold.ts'
import { soughtTokens } from '../query.ts'
import { counted, database, marks } from './cacheDb.ts'
import { fileSaying } from './cacheFileTexts.ts'
import { allOf, ALWAYS, anyOf, fullTextMatch, like, matching, type Condition } from './cacheQuery.ts'
import { summary, type MessageRow } from './cacheRows.ts'
import { attachedBytes, oncePerMessage, oncePerMessageIn } from './listed.ts'
import { passageInMessage, passageOfFile } from './passages.ts'
import { withWoke } from './woken.ts'
import type { SearchOrder, Summary } from '../api/mail.ts'
import type { Position } from './cursors.ts'

const FOUND = 200

export type Place = { path: string; outOf?: string; notAlsoIn?: string[] }

export const positionOf = (last: Summary): Position => ({ date: last.date, uid: last.uid, folder: last.folder, id: last.messageId, bytes: attachedBytes(last) })

export function withAddress(accountId: string, address: string, skip: string[] = []) {
  const db = database()
  const words = foldedWords(address)
  if (!db || !words.length) return []
  const exact = like(`<${address}>`)
  const rows = db
    .prepare(
      `SELECT * FROM messages WHERE account = ? AND rowid IN (SELECT rowid FROM text WHERE text MATCH ?)
         AND (fold(from_text) LIKE ? ESCAPE '\\' OR fold(to_text) LIKE ? ESCAPE '\\' OR fold(cc_text) LIKE ? ESCAPE '\\')
         AND folder NOT IN (${marks(skip)})
       ORDER BY date DESC, uid DESC`,
    )
    .all(accountId, `people : "${words.join(' ')}"`, exact, exact, exact, ...skip) as MessageRow[]
  return withWoke(
    accountId,
    oncePerMessage(rows, (row) => row.message_id).map((row) => ({ ...summary(row), files: JSON.parse(row.files ?? '[]'), zone: row.zone || null, meeting: Boolean(row.meeting) })),
  )
}

function matchingIn(accountId: string, places: Place[], text: string, now: Date, own: string[]) {
  const notIn = (folder: string, column: 'message_id' | 'thread_id'): Condition => ({
    sql: `coalesce(${column}, '') NOT IN (SELECT ${column} FROM messages WHERE account = ? AND folder = ? AND ${column} IS NOT NULL)`,
    params: [accountId, folder],
  })
  const inPlace = ({ path, outOf, notAlsoIn = [] }: Place): Condition =>
    allOf([{ sql: 'folder = ?', params: [path] }, ...(outOf ? [notIn(outOf, 'message_id'), notIn(outOf, 'thread_id')] : []), ...notAlsoIn.map((folder) => notIn(folder, 'message_id'))])
  return allOf([{ sql: 'account = ?', params: [accountId] }, anyOf(places.map(inPlace)), matching(text, now, own)])
}

type Falling = { keys: string[]; at: (after: Position) => (string | number)[] }

const NEWEST: Falling = { keys: ['date', 'uid', 'folder'], at: ({ date, uid, folder = '' }) => [date, uid, folder] }
const LARGEST: Falling = {
  keys: ["(SELECT coalesce(sum(value ->> '$.size'), 0) FROM json_each(coalesce(files, '[]')))", ...NEWEST.keys],
  at: (after) => [after.bytes ?? 0, ...NEWEST.at(after)],
}

const byFalling = ({ at }: Falling) => (a: Summary, b: Summary) => {
  const [first, second] = [at(positionOf(a)), at(positionOf(b))]
  const differs = first.findIndex((value, i) => value !== second[i])
  if (differs < 0) return 0
  return first[differs] < second[differs] ? 1 : -1
}

const beyond = ({ keys, at }: Falling, after: Position): Condition => ({
  sql: `(${keys.join(', ')}) < (${marks(keys)}) AND (? = '' OR coalesce(message_id, '') != ?)`,
  params: [...at(after), after.id ?? '', after.id ?? ''],
})

export function newestMatches(accountId: string, places: Place[], text: string, { own = [], now = new Date(), most }: { own?: string[]; now?: Date; most: number }): Summary[] {
  const db = database()
  if (!db || !places.length) return []
  const found = matchingIn(accountId, places, text, now, own)
  const rows = db.prepare(`SELECT * FROM messages WHERE ${found.sql} ORDER BY date DESC, uid DESC LIMIT ?`).all(...found.params, most) as MessageRow[]
  return withWoke(accountId, oncePerMessageIn(places.map((p) => p.path), rows.map(summary)))
}

export function searchPage(accountId: string, places: Place[], text: string, { after = null, own = [], now = new Date(), most = FOUND, order }: { after?: Position | null; own?: string[]; now?: Date; most?: number; order?: SearchOrder } = {}): { messages: Summary[]; left: number } {
  const db = database()
  if (!db || !places.length) return { messages: [], left: 0 }
  const folders = places.map((p) => p.path)
  const found = matchingIn(accountId, places, text, now, own)
  const falling = order === 'largest' ? LARGEST : NEWEST
  const shown = allOf([found, after ? beyond(falling, after) : ALWAYS])
  const select = db.prepare(`SELECT * FROM messages WHERE ${shown.sql} ORDER BY ${falling.keys.map((key) => `${key} DESC`).join(', ')} LIMIT ?`)
  let messages: Summary[]
  for (let limit = most * folders.length; ; limit *= 4) {
    const rows = select.all(...shown.params, limit) as MessageRow[]
    messages = withWoke(accountId, oncePerMessageIn(folders, rows.map(summary)))
      .sort(byFalling(falling))
      .slice(0, most)
    if (messages.length >= most || rows.length < limit) break
  }
  return { messages: withPassages(messages, text), left: messages.length < most ? 0 : countBeyond(falling, messages.at(-1)!, found) }
}

function countBeyond(falling: Falling, last: Summary, found: Condition) {
  const rest = allOf([found, beyond(falling, positionOf(last))])
  return counted(database()!.prepare(`SELECT count(DISTINCT coalesce(message_id, folder || ' ' || uid)) AS n FROM messages WHERE ${rest.sql}`).get(...rest.params))
}

export function withPassages(messages: Summary[], query: string): Summary[] {
  const select = database()?.prepare('SELECT rowid, body, file_text FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const sought = soughtTokens(query)
  return messages.map((message) => {
    const row = select?.get(message.accountId, message.folder, message.uid) as SearchedRow | undefined
    return row ? { ...message, ...(foundInFile(row, sought) ?? { snippet: passageInMessage(message, row.body, query) }) } : message
  })
}

type SearchedRow = { rowid: number; body: string | null; file_text: string | null }

function foundInFile({ rowid, file_text: source }: SearchedRow, sought: ReturnType<typeof soughtTokens>) {
  if (!source) return null
  // node:sqlite binds numbers as reals, and FTS5 ignores a rowid that isn't an integer.
  const inMessage = database()!.prepare('SELECT 1 FROM text WHERE rowid = CAST(? AS INTEGER) AND text MATCH ?')
  for (const { raw, value } of sought) {
    const match = fullTextMatch(raw)
    const file = match && !inMessage.get(rowid, match) && fileSaying(source, match)
    if (file) return { snippet: passageOfFile(file.text, value), foundIn: { name: file.name, type: file.type } }
  }
  return null
}
