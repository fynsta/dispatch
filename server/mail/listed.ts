// A message as lists name and order it, for the server and the window alike.

import type { Summary } from '../api/mail.js'

/** The account ID feed items are listed under, in views, summaries and the per-account folder and unread counts. */
export const FEEDS = 'feeds'

/** The ID a list knows a message by: its account, folder and UID there. */
export const listedId = ({ accountId, folder, uid }: { accountId: string; folder: string; uid: number }): string => `${accountId}:${folder}:${uid}`

/** The account, folder (which may hold colons) and UID of the ID `listedId` gave a message, or null for another string. */
export function listedAt(id: string): { accountId: string; folder: string; uid: number } | null {
  const [, accountId, folder, uid] = /^([^:]+):(.+):(\d+)$/.exec(id) ?? []
  return uid ? { accountId, folder, uid: Number(uid) } : null
}

/** The account of a message by the ID `listedId` gave it. */
export const accountOfListed = (id: string): string => listedAt(id)?.accountId ?? ''

/** The most messages of each account that every message of a list (⌘A) holds. */
export const EVERY = 10_000

/** `list` with a message in several folders once, as its first copy; one without a Message-ID always stays. */
export function oncePerMessage<T>(list: T[], idOf: (item: T) => string | null | undefined): T[] {
  const seen = new Set<string>()
  return list.filter((item) => {
    const id = idOf(item)
    return !id || (!seen.has(id) && Boolean(seen.add(id)))
  })
}

/** The files a list summary names, left out when there are none. */
export const withFiles = (files: NonNullable<Summary['files']>) => (files.length ? { files } : {})

/** Newest first, by arrival or by when a snooze woke it. */
export const newestFirst = (a: Summary, b: Summary): number => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid

/** The messages of several accounts' results, each with its account, newest first. */
export const newestAcross = <A>(results: { account: A; messages: Summary[] }[]) =>
  results.flatMap(({ account, messages }) => messages.map((message) => ({ ...message, account }))).sort(newestFirst)
