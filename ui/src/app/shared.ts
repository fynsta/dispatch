import type { Dispatch, SetStateAction } from 'react'
import { itemOf, type Account, type Folder, type Person, type Settings, type Summary, type TaskList, type Updates } from '../api'
import { startOfDay } from '../calendar/calendar'
import type { Command } from '../components/Palette'
import type { Section } from '../settings/Settings'
import type { Thread } from '../mail/threads'
import { describe, type Choice } from '../times'

// What App.tsx keeps for the whole screen and hands the parts of it in this folder: each part's state and actions are a
// hook of their own (useCalendar, useTasks, …), given what they share through `Shared`.

/** What the app offers beyond the browser; see /api/desktop. */
export type Desktop = { quickLook: boolean; mailApp: 'default' | 'other' | null; login: boolean | null; updates?: Updates | null; print: boolean; pdf: boolean; windows: boolean; filesKey?: string; open: boolean; keyring: boolean; saveAll?: boolean; spotlight?: boolean; handoff?: boolean; browser?: string | null }

// The sidebar as icons only, which it snaps to when dragged narrower than SIDEBAR_SNAP; between the two, no size reads well.
export const SIDEBAR_RAIL = 60
export const SIDEBAR_SNAP = 130

export type Overlay =
  | { name: 'palette'; text?: string; commands?: Command[]; placeholder?: string; typed?: (text: string) => Command | null }
  | { name: 'delete-folder'; account: Account; folder: Folder; size?: FolderSize }
  | { name: 'delete-task-list'; list: TaskList }
  | { name: 'clear-trash'; trashes: Trash[] }
  | { name: 'delete-for-good'; threads: Thread[]; messages: number }
  | { name: 'confirm-bulk'; title: string; confirm: string; run: () => void }
  | { name: 'when'; title: string; choices: Choice[]; onPick: (at: Date) => void }
  | { name: 'shortcuts' }
  | { name: 'about' }
  | { name: 'settings'; section: Section; start?: { name: 'email' } | { name: 'settings'; id: string } }
  | { name: 'autoreply'; accountIds: string[] }
  | { name: 'filters'; accountIds?: string[] }
  | { name: 'new-filter'; accountIds: string[]; query?: string }
  | { name: 'split'; query: string }
  | { name: 'source'; summary: Summary }
  | { name: 'subscribe' }
  | { name: 'subscribe-calendar' }
  | { name: 'booking-link' }
  | { name: 'ask' }
  | { name: 'save-contact'; account: Account; person: Person; organization?: string; error: string }
  | { name: 'new-contact'; start: string }
  | null
/** Something Z takes back, newest last. */
export type Undo = { run: () => Promise<void> | void }
/** What deleting a folder takes with it: it and the folders in it, and their messages. */
export type FolderSize = { folders: number; messages: number }
/** An account's Trash, to clear, with how much is in it once counted. */
export type Trash = { account: Account; folder: Folder; size?: FolderSize }

export const KIND_NAMES = { google: 'Google', microsoft: 'Microsoft', password: 'IMAP' }

/** What every part of the screen is handed: the accounts, the settings, and how to say, ask and undo. */
export type Shared = {
  /** The accounts in the sidebar's order; null until they are listed. */
  accounts: Account[] | null
  settings: Settings
  setSettings: Dispatch<SetStateAction<Settings>>
  saveSettings: (changes: Partial<Settings>) => void
  notify: (text: string, undo?: boolean, duration?: number) => void
  setOverlay: Dispatch<SetStateAction<Overlay>>
  openSettings: (section: Section, start?: Extract<Overlay, { name: 'settings' }>['start']) => void
  remember: (undo: Undo) => void
  /** A shortcut's first key, for the hints beside what it does. */
  k: (id: string) => string | undefined
}

export const newestFirst = (a: Summary, b: Summary) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
// A conversation reads in the order it was written, whenever part of it came back from snoozing.
export const oldestFirst = (a: Summary, b: Summary) => a.date.localeCompare(b.date) || a.uid - b.uid
/** A time as it reads in a sentence: "snoozed until tomorrow, 08:00", today and tomorrow in small letters in any language. */
export const timeOf = (at: Date) => {
  const said = describe(at)
  const days = Math.round((startOfDay(at).getTime() - startOfDay(new Date()).getTime()) / 86_400_000)
  return days === 0 || days === 1 ? said.charAt(0).toLowerCase() + said.slice(1) : said
}
/** What a conversation's size is asked and kept by: it, and how many of its messages the list has. */
export const sizeKey = (t: Thread) => `${t.id}\n${t.messages.length}`
/** The Message-IDs a conversation's messages have and answer, by which its other messages are found. */
export const idsOf = (messages: Summary[]) => [...new Set(messages.flatMap((m) => [m.messageId, ...m.parents]).filter((id): id is string => Boolean(id)))]
/** The labels of the user's own a conversation's messages have, by their folders' paths. */
export const labelsOn = (messages: Summary[]) => [...new Set(messages.flatMap((m) => m.labels ?? []))].sort()
/** A conversation as the server finds the rest of it: its messages, the Message-IDs they have and answer, and the host's thread ID. */
export const conversationOf = (t: Thread) => ({ items: t.messages.map(itemOf), ids: idsOf(t.messages), threadId: t.latest.threadId })
