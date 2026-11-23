import type { Dispatch, SetStateAction } from 'react'
import { FOLDER_COLORS, type FolderColor } from '../../../server/mail/foldercolors.ts'
import { named, type Command } from '../components/Palette'
import { computer } from '../platform'
import type { Section } from '../settings/sections'
import type { Thread } from '../mail/threads'
import type { Trash } from '../mail/FolderDialogs'
import type { Shown } from '../mail/FileViewer'
import type { Choice } from '../times'
import { t } from '../i18n'
import type { Account } from '../../../server/api/accounts.js'
import type { Folder, FolderSize, Summary } from '../../../server/api/mail.js'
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
  | { name: 'file'; files: Shown[]; at: number }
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

/** What most screen parts need: accounts, settings, notify, overlay and undo helpers. */
export type Shared = {
  /** Accounts in sidebar order; null until loaded. */
  accounts: Account[] | null
  accountOf: (id?: string | null) => Account | undefined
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
  /** A reason the name can't be taken (as folderRefuses gives), shown instead, or '' to offer nothing; ↵ then does nothing. */
  refused?: (name: string) => string | null
}

/** Opens an overlay, as `setOverlay` does. */
type Show = (overlay: Overlay) => void

/** Asks for a name in the palette, `initial` typed in; ↵ takes the typed text. */
export function askName(setOverlay: Show, { placeholder, group, label, onName, initial = '', refused = () => null }: Asking) {
  const typed = (name: string) => {
    const why = refused(name)
    return why === null ? { id: 'name', ...label(name), group, run: () => onName(name) } : why || null
  }
  setOverlay({ name: 'palette', commands: [], text: initial, placeholder, typed })
}

/** Asks in the palette whether to do something that can't be taken back: `question` above the one command that does it. */
export function askConfirm(setOverlay: Show, question: string, command: Command) {
  setOverlay({ name: 'palette', placeholder: question, commands: [command] })
}

/** Asks for one of the folder colors in the palette, or none (null). */
export function askColor(setOverlay: Show, placeholder: string, group: string, onColor: (color: FolderColor | null) => void) {
  setOverlay({
    name: 'palette',
    placeholder,
    commands: [
      ...FOLDER_COLORS.map((c) => ({ id: `color:${c.color}`, label: t(c.name), group, swatch: c.shown, run: () => onColor(c) })),
      { id: 'color:none', label: t('No color'), group, swatch: null, run: () => onColor(null) },
    ],
  })
}

/** Rename… for a calendar or task list called `name`: asks for the new name; `rename` gets it and what to say once renamed. */
export function askRename(setOverlay: Show, name: string, group: string, rename: (to: string, done: string) => void) {
  askName(setOverlay, {
    placeholder: t('New name for {list}…', { list: name }),
    group,
    initial: name,
    label: (to) => named('Rename {list} to {name}', { list: name, name: to }),
    onName: (to) => rename(to, t('Renamed {list} to {name}', { list: name, name: to })),
  })
}

/** Color… for a calendar or task list called `name`; `color` gets the color shown (null for none) and what to say once set. */
export function askListColor(setOverlay: Show, name: string, color: (shown: string | null, done: string) => void) {
  askColor(setOverlay, t('Color for {list}…', { list: name }), computer(t('On this Mac')), (c) =>
    color(c && c.shown, c ? t('Colored {list}', { list: name }) : t('Took the color off {list}', { list: name })),
  )
}

