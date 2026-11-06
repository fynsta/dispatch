import type { Dispatch, SetStateAction } from 'react'
import { itemOf, type Account, type Folder, type FolderSize, type Message, type Person, type Settings, type Summary, type TaskList } from '../api'
import { startOfDay } from '../calendar/calendar'
import type { Command } from '../components/Palette'
import type { Section } from '../settings/Settings'
import type { Thread } from '../mail/threads'
import { describe, type Choice } from '../times'
import { locale } from '../i18n'

// Each part of App has its own hook (useCalendar, useTasks, …). They share state through four providers instead of
// arguments: `useData` (data.tsx: server data, settings, toast), `useScreen` (screen.tsx: overlay, undos), `useView`
// (view.tsx: view and search) and `useList` (listing.tsx: the list and open conversation). Parts that aren't hooks
// are given `useShared()`'s `Shared`.

/** Desktop-only features, from GET /api/desktop. */
export type { Desktop } from '../api'

export type Overlay =
  | { name: 'palette'; text?: string; commands?: Command[]; placeholder?: string; typed?: (text: string) => Command | string | null }
  | { name: 'delete-folder'; account: Account; folder: Folder; size?: FolderSize }
  | { name: 'delete-task-list'; list: TaskList }
  | { name: 'clear-trash'; trashes: Trash[] }
  | { name: 'delete-for-good'; threads: Thread[]; messages: number; from: 'trash' | 'spam' }
  | { name: 'confirm-bulk'; title: string; confirm: string; run: () => void }
  | { name: 'when'; title: string; choices: Choice[]; onPick: (at: Date) => void }
  | { name: 'shortcuts' }
  | { name: 'about' }
  | { name: 'settings'; section: Section; start?: { name: 'email' } | { name: 'settings'; id: string } | { name: 'export' } }
  | { name: 'autoreply'; accountIds: string[] }
  | { name: 'filters'; accountIds?: string[] }
  | { name: 'new-filter'; accountIds: string[]; query?: string }
  | { name: 'split'; query: string }
  | { name: 'source'; summary: Summary }
  | { name: 'file'; summary: Summary; files: Message['attachments']; at: number }
  | { name: 'subscribe' }
  | { name: 'subscribe-calendar' }
  | { name: 'booking-link' }
  | { name: 'ask' }
  | { name: 'save-contact'; account: Account; title: string; error: string; retry: () => void }
  | { name: 'new-contact'; start: string }
  | { name: 'duplicates' }
  | null
/** Something Z can undo. */
export type Undo = { run: () => Promise<void> | void }
/** An account's Trash folder to clear; `size` is set once counted. */
export type Trash = { account: Account; folder: Folder; size?: FolderSize }

export const KIND_NAMES = { google: 'Google', microsoft: 'Microsoft', password: 'IMAP' }

/** What most screen parts need: accounts, settings, notify, overlay and undo helpers. */
export type Shared = {
  /** Accounts in sidebar order; null until loaded. */
  accounts: Account[] | null
  settings: Settings
  setSettings: Dispatch<SetStateAction<Settings>>
  saveSettings: (changes: Partial<Settings>) => void
  notify: (text: string, undo?: boolean, duration?: number) => void
  setOverlay: Dispatch<SetStateAction<Overlay>>
  openSettings: (section: Section, start?: Extract<Overlay, { name: 'settings' }>['start']) => void
  remember: (undo: Undo) => void
  /** A shortcut's first key, for hints. */
  k: (id: string) => string | undefined
}

export const newestFirst = (a: Summary, b: Summary) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
// Date order, ignoring snooze wake times, so a message that woke from snoozing keeps its place in the conversation.
export const oldestFirst = (a: Summary, b: Summary) => a.date.localeCompare(b.date) || a.uid - b.uid
/** A time for use in a sentence ("snoozed until tomorrow, 08:00"): today and tomorrow are lowercased in any language. */
export const timeOf = (at: Date) => {
  const label = describe(at)
  const days = Math.round((startOfDay(at).getTime() - startOfDay(new Date()).getTime()) / 86_400_000)
  return days === 0 || days === 1 ? label.charAt(0).toLowerCase() + label.slice(1) : label
}
/** Cache key for a conversation's size: its ID plus how many messages the list has. */
/** How many conversations there are, as a question about them says it. */
export const many = (list: Thread[]) => list.length.toLocaleString(locale())

export const sizeKey =(t: Thread) => `${t.id}\n${t.messages.length}`
/** Every Message-ID a conversation's messages have or reference, used to find its other messages. */
export const idsOf = (messages: Pick<Summary, 'messageId' | 'parents'>[]) => [...new Set(messages.flatMap((m) => [m.messageId, ...m.parents]).filter((id): id is string => Boolean(id)))]
/** User labels on a conversation's messages, as folder paths. */
export const labelsOn = (messages: Summary[]) => [...new Set(messages.flatMap((m) => m.labels ?? []))].sort()
/** A conversation as the server wants it when looking for the rest: items, Message-IDs and the host's thread ID. */
export const conversationOf = (t: Thread) => ({ items: t.messages.map(itemOf), ids: idsOf(t.messages), threadId: t.latest.threadId })
