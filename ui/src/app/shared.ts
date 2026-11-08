import type { Dispatch, SetStateAction } from 'react'
import { FOLDER_COLORS, itemOf } from '../api'
import { startOfDay } from '../calendar/calendar'
import type { Command } from '../components/Palette'
import type { Section } from '../settings/Settings'
import type { Thread } from '../mail/threads'
import { describe, type Choice } from '../times'
import { locale, t } from '../i18n'
import type { Account } from '../../../server/api/accounts.js'
import type { Folder, FolderSize, Message, Summary } from '../../../server/api/mail.js'
import type { Settings } from '../../../server/api/settings.js'
import type { TaskList } from '../../../server/api/tasks.js'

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
  /** `fromSettings` when Settings → Calendars asked, which closing goes back to. */
  | { name: 'subscribe-calendar'; fromSettings?: boolean }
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

type Asking = {
  placeholder: string
  group: string
  /** What ↵ does with the typed name, as a command's label. */
  label: (name: string) => Pick<Command, 'label' | 'shown'>
  onName: (name: string) => void
  initial?: string
  /** A reason the name can't be taken (as folderRefuses gives), shown instead; ↵ then does nothing. */
  refused?: (name: string) => string | null
}

/** Asks for a name in the palette, `initial` typed in; ↵ takes the typed text. */
export function askName(setOverlay: Shared['setOverlay'], { placeholder, group, label, onName, initial = '', refused = () => null }: Asking) {
  setOverlay({ name: 'palette', commands: [], text: initial, placeholder, typed: (name) => refused(name) ?? { id: 'name', ...label(name), group, run: () => onName(name) } })
}

/** Asks for one of the folder colors in the palette, or none (null). */
export function askColor(setOverlay: Shared['setOverlay'], placeholder: string, group: string, onColor: (color: (typeof FOLDER_COLORS)[number] | null) => void) {
  setOverlay({
    name: 'palette',
    placeholder,
    commands: [
      ...FOLDER_COLORS.map((c) => ({ id: `color:${c.color}`, label: t(c.name), group, swatch: c.shown, run: () => onColor(c) })),
      { id: 'color:none', label: t('No color'), group, swatch: null, run: () => onColor(null) },
    ],
  })
}

export const newestFirst =(a: Summary, b: Summary) => (b.woke ?? b.date).localeCompare(a.woke ?? a.date) || b.uid - a.uid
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
