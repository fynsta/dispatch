import { createContext, useCallback, useContext, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { t } from '../i18n'
import type { Section } from '../settings/sections'
import { useData, type Data } from './data'
import { useToasting } from '../toast'
import type { Command } from '../components/Palette'
import type { Thread } from '../mail/threads'
import type { Trash } from '../mail/FolderDialogs'
import type { Shown } from '../mail/FileViewer'
import type { Choice } from '../times'
import type { ServerError } from '../api'
import type { Account } from '../../../server/api/accounts.ts'
import type { Folder, FolderSize, Summary } from '../../../server/api/mail.ts'
import type { TaskList } from '../../../server/api/tasks.ts'

export type Overlay =
  | { name: 'palette'; text?: string; commands?: Command[]; placeholder?: string; typed?: (text: string) => Command | string | null }
  | { name: 'delete-folder'; account: Account; folder: Folder; size?: FolderSize }
  | { name: 'delete-task-list'; list: TaskList }
  | { name: 'clear-trash'; trashes: Trash[] }
  | { name: 'delete-for-good'; threads: Thread[]; messages: number; from: 'trash' | 'spam' }
  | { name: 'confirm'; title: string; detail?: string; confirm: string; cancel?: string; danger?: boolean; run: () => void }
  | { name: 'when'; title: string; choices: Choice[]; onPick: (at: Date) => void }
  | { name: 'go-date' }
  | { name: 'calendar-statistics' }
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
  | { name: 'subscribe-calendar'; url?: string; fromSettings?: boolean }
  | { name: 'booking-link' }
  | { name: 'ask' }
  | { name: 'save-contact'; account: Account; title: string; error: ServerError; retry: () => void }
  | { name: 'new-contact' }
  | { name: 'duplicates' }
  | { name: 'used-for' }
  | null

export type Undo = { run: () => Promise<void> | void }

export type Shared = Pick<Data, 'accounts' | 'accountOf' | 'settings' | 'setSettings' | 'saveSettings' | 'notify' | 'k'> & Pick<Screen, 'setOverlay' | 'openSettings' | 'remember'>

export type Screen = {
  overlay: Overlay
  setOverlay: Dispatch<SetStateAction<Overlay>>
  setUnderneath: (overlay: Overlay) => void
  closeOverlay: () => void
  openSettings: (section: Section, start?: Extract<Overlay, { name: 'settings' }>['start']) => void
  remember: (undo: Undo) => void
  forget: (undo: Undo) => void
  undoLast: () => Promise<void>
}

const ScreenContext = createContext<Screen | null>(null)

export function useScreen(): Screen {
  const screen = useContext(ScreenContext)
  if (!screen) throw new Error('useScreen is used outside ScreenProvider')
  return screen
}

export function useShared(): Shared {
  const { accounts, accountOf, settings, setSettings, saveSettings, notify, k } = useData()
  const { setOverlay, openSettings, remember } = useScreen()
  return { accounts, accountOf, settings, setSettings, saveSettings, notify, setOverlay, openSettings, remember, k }
}

export function ScreenProvider({ children }: { children: ReactNode }) {
  const { notify } = useToasting()
  const [onTop, setOverlay] = useState<Overlay>(null)
  const [underneath, setUnderneath] = useState<Overlay>(null)
  const overlay = onTop ?? underneath
  const undos = useRef<Undo[]>([])

  const closeOverlay = useCallback(() => setOverlay(null), [])
  const openSettings = useCallback<Screen['openSettings']>((section, start) => setOverlay({ name: 'settings', section, start }), [])
  const remember = useCallback((undo: Undo) => void (undos.current = [...undos.current.slice(-19), undo]), [])
  const forget = useCallback((undo: Undo) => void (undos.current = undos.current.filter((u) => u !== undo)), [])
  const undoLast = useCallback(async () => {
    const undo = undos.current.pop()
    if (!undo) return notify(t('Nothing to undo'))
    try {
      await undo.run()
    } catch (e) {
      notify((e as Error).message)
    }
  }, [notify])
  const screen = useMemo(() => ({ overlay, setOverlay, setUnderneath, closeOverlay, openSettings, remember, forget, undoLast }), [overlay, closeOverlay, openSettings, remember, forget, undoLast])

  return <ScreenContext.Provider value={screen}>{children}</ScreenContext.Provider>
}
