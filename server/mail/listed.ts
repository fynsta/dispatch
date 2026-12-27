import type { SearchOrder, Summary } from '../api/mail.ts'

export const FEEDS = 'feeds'

export const listedId = ({ accountId, folder, uid }: { accountId: string; folder: string; uid: number }): string => `${accountId}:${folder}:${uid}`

export function listedAt(id: string): { accountId: string; folder: string; uid: number } | null {
  const [, accountId, folder, uid] = /^([^:]+):(.+):(\d+)$/.exec(id) ?? []
  return uid ? { accountId, folder, uid: Number(uid) } : null
}

export const byFolder = <I extends { accountId: string; folder: string }>(items: I[]) =>
  [...Map.groupBy(items, (item) => `${item.accountId}\n${item.folder}`).values()].map((group) => ({ accountId: group[0].accountId, folder: group[0].folder, items: group }))

export const accountOfListed = (id: string): string => listedAt(id)?.accountId ?? ''

export const EVERY = 10_000

export type Position = { date: string; uid: number }

export const cursorAt = ({ date, uid }: Position): string => `${date} ${uid}`

export function positionAt(cursor: string): Position {
  const gap = cursor.lastIndexOf(' ')
  return { date: cursor.slice(0, gap), uid: Number(cursor.slice(gap + 1)) }
}

export function oncePerMessage<T>(list: T[], idOf: (item: T) => string | null | undefined): T[] {
  const seen = new Set<string>()
  return list.filter((item) => {
    const id = idOf(item)
    return !id || (!seen.has(id) && Boolean(seen.add(id)))
  })
}

export const oncePerMessageIn = (folders: string[], messages: Summary[]) =>
  oncePerMessage(messages.toSorted((a, b) => folders.indexOf(a.folder) - folders.indexOf(b.folder)), (m) => m.messageId)

export const withFiles = (files: NonNullable<Summary['files']>) => (files.length ? { files } : {})

export const newestFirst = (a: Summary, b: Summary): number => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid

const newestLast = (a: Summary, b: Summary): number => newestFirst(b, a)

export const attachedBytes = ({ files = [] }: Pick<Summary, 'files'>): number => files.reduce((sum, file) => sum + file.size, 0)

const largestFirst = (a: Summary, b: Summary): number => attachedBytes(b) - attachedBytes(a) || newestFirst(a, b)

export const pageOrder = (order: SearchOrder | undefined) => (order === 'oldest' ? newestLast : order === 'largest' ? largestFirst : newestFirst)

export const newestAcross = <A, M extends Summary>(results: { account: A; messages: M[] }[]) =>
  results.flatMap(({ account, messages }) => messages.map((message) => ({ ...message, account }))).sort(newestFirst)
