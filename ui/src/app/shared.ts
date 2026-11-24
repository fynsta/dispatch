import type { Data } from './data'
import type { Screen } from './screen'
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
import type { ServerError } from '../api'
import type { Folder, FolderSize, Summary } from '../../../server/api/mail.js'
import type { TaskList } from '../../../server/api/tasks.js'

export type Overlay =
  | { name: 'palette'; text?: string; commands?: Command[]; placeholder?: string; typed?: (text: string) => Command | string | null }
  | { name: 'delete-folder'; account: Account; folder: Folder; size?: FolderSize }
  | { name: 'delete-task-list'; list: TaskList }
  | { name: 'clear-trash'; trashes: Trash[] }
  | { name: 'delete-for-good'; threads: Thread[]; messages: number; from: 'trash' | 'spam' }
  | { name: 'confirm'; title: string; detail?: string; confirm: string; danger?: boolean; run: () => void }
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
  | { name: 'subscribe-calendar'; fromSettings?: boolean }
  | { name: 'booking-link' }
  | { name: 'ask' }
  | { name: 'save-contact'; account: Account; title: string; error: ServerError; retry: () => void }
  | { name: 'new-contact'; start: string }
  | { name: 'duplicates' }
  | null
export type Undo = { run: () => Promise<void> | void }

export type Shared = Pick<Data, 'accounts' | 'accountOf' | 'settings' | 'setSettings' | 'saveSettings' | 'notify' | 'k'> & Pick<Screen, 'setOverlay' | 'openSettings' | 'remember'>

type Asking = {
  placeholder: string
  group: string
  label: (name: string) => Pick<Command, 'label' | 'shown'>
  onName: (name: string) => void
  initial?: string
  refused?: (name: string) => string | null
}

type Show = (overlay: Overlay) => void

export function askName(setOverlay: Show, { placeholder, group, label, onName, initial = '', refused = () => null }: Asking) {
  const typed = (name: string) => {
    const why = refused(name)
    return why === null ? { id: 'name', ...label(name), group, run: () => onName(name) } : why || null
  }
  setOverlay({ name: 'palette', commands: [], text: initial, placeholder, typed })
}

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

export function askRename(setOverlay: Show, name: string, group: string, rename: (to: string, done: string) => void) {
  askName(setOverlay, {
    placeholder: t('New name for {list}…', { list: name }),
    group,
    initial: name,
    label: (to) => named('Rename {list} to {name}', { list: name, name: to }),
    onName: (to) => rename(to, t('Renamed {list} to {name}', { list: name, name: to })),
  })
}

export function askListColor(setOverlay: Show, name: string, color: (shown: string | null, done: string) => void) {
  askColor(setOverlay, t('Color for {list}…', { list: name }), computer(t('On this Mac')), (c) =>
    color(c && c.shown, c ? t('Colored {list}', { list: name }) : t('Took the color off {list}', { list: name })),
  )
}

