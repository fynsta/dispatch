import { createContext, useCallback, useContext, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { t } from '../i18n'
import type { Section } from '../settings/sections'
import { useData, type Data } from './data'
import { useToasting } from '../toast'
import { refuseUndo, type Undoing } from '../undoing'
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
  | { name: 'palette'; text?: string; commands?: Command[]; placeholder?: string; typed?: (text: string) => Command | string | null; over?: Overlay }
  | { name: 'delete-folder'; account: Account; folder: Folder; size?: FolderSize }
  | { name: 'delete-task-list'; list: TaskList }
  | { name: 'clear-trash'; trashes: Trash[] }
  | { name: 'delete-for-good'; threads: Thread[]; messages: number; from: 'trash' | 'spam' }
  | { name: 'confirm'; title: string; detail?: string; confirm: string; cancel?: string; danger?: boolean; run: () => void }
  | { name: 'when'; title: string; choices: Choice[]; onPick: (at: Date) => void }
  | { name: 'go-date' }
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
  | null

export type Undo = { run: () => Promise<void> | void; typedIn?: Element | null }

export type Shared = Pick<Data, 'accounts' | 'accountOf' | 'settings' | 'setSettings' | 'saveSettings' | 'notify' | 'k'> & Pick<Screen, 'setOverlay' | 'openSettings' | 'remember'> & Undoing

export type Screen = Undoing & {
  overlay: Overlay
  setOverlay: Dispatch<SetStateAction<Overlay>>
  closeOverlay: () => void
  closeOverlays: () => void
  openSettings: (section: Section, start?: Extract<Overlay, { name: 'settings' }>['start']) => void
  remember: (undo: Undo) => void
  forget: (undo: Undo) => void
  undoLast: () => Promise<void>
}

export const beneath = (overlay: Overlay): Overlay => (overlay?.name === 'palette' ? (overlay.over ?? null) : null)

const ScreenContext = createContext<Screen | null>(null)

export function useScreen(): Screen {
  const screen = useContext(ScreenContext)
  if (!screen) throw new Error('useScreen is used outside ScreenProvider')
  return screen
}

export function useShared(): Shared {
  const { accounts, accountOf, settings, setSettings, saveSettings, notify, k } = useData()
  const { setOverlay, openSettings, remember, undoable, cannotUndo } = useScreen()
  return { accounts, accountOf, settings, setSettings, saveSettings, notify, setOverlay, openSettings, remember, undoable, cannotUndo, k }
}

export function ScreenProvider({ children }: { children: ReactNode }) {
  const { notify, clearToast } = useToasting()
  const [overlay, setOverlay] = useState<Overlay>(null)
  const undos = useRef<Undo[]>([])

  const closeOverlay = useCallback(() => setOverlay(beneath), [])
  const closeOverlays = useCallback(() => setOverlay(null), [])
  const openSettings = useCallback<Screen['openSettings']>((section, start) => setOverlay({ name: 'settings', section, start }), [])
  const remember = useCallback((undo: Undo) => void (undos.current = [...undos.current.slice(-19), undo]), [])
  const forget = useCallback((undo: Undo) => void (undos.current = undos.current.filter((u) => u !== undo)), [])
  const rememberUnlessRefused = useCallback(
    <T,>(change: Promise<T>, run: Undo['run'], typedIn?: Undo['typedIn']) => {
      if (typedIn && undos.current.at(-1)?.typedIn === typedIn) return change
      const undo = { run, typedIn }
      remember(undo)
      change.catch(() => forget(undo))
      return change
    },
    [remember, forget],
  )
  const undoable = useCallback<Screen['undoable']>(
    (change, putBack, typedIn) =>
      rememberUnlessRefused(
        change,
        async () => {
          await putBack(await change)
          notify(t('Undone'))
        },
        typedIn,
      ),
    [notify, rememberUnlessRefused],
  )
  const cannotUndo = useCallback<Screen['cannotUndo']>((change) => rememberUnlessRefused(change, refuseUndo), [rememberUnlessRefused])
  const undoLast = useCallback(async () => {
    const undo = undos.current.pop()
    if (!undo) return notify(t('Nothing to undo'))
    clearToast()
    try {
      await undo.run()
    } catch (e) {
      notify((e as Error).message)
    }
  }, [notify, clearToast])
  const screen = useMemo(
    () => ({ overlay, setOverlay, closeOverlay, closeOverlays, openSettings, remember, forget, undoable, cannotUndo, undoLast }),
    [overlay, closeOverlay, closeOverlays, openSettings, remember, forget, undoable, cannotUndo, undoLast],
  )

  return <ScreenContext.Provider value={screen}>{children}</ScreenContext.Provider>
}
