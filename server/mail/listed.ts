// A message as lists name and order it, for the server and the window alike.

import type { Summary } from '../api/mail.js'

/** The account ID feed items are listed under, in views, summaries and the per-account folder and unread counts. */
export const FEEDS = 'feeds'

/** The ID a list knows a message by: its account, folder and UID there. */
export const listedId = ({ accountId, folder, uid }: { accountId: string; folder: string; uid: number }): string => `${accountId}:${folder}:${uid}`

/** The account of a message by the ID `listedId` gave it. */
export const accountOfListed = (id: string): string => id.slice(0, id.indexOf(':'))

/** The most messages of each account that every message of a list (⌘A) holds. */
export const EVERY = 10_000

/** Newest first, by arrival or by when a snooze woke it. */
export const newestFirst = (a: Summary, b: Summary): number => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
