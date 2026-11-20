import { createContext, useCallback, useContext, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { t } from '../i18n'
import type { Section } from '../settings/sections'
import { useData } from './data'
import type { Overlay, Shared, Undo } from './shared'
import { useToasting } from './toast'

/*
 * The open dialog, menu or palette (`overlay`) and the undo stack (newest last) that Z pops.
 * Read through `useScreen`.
 */

export type Screen = {
  overlay: Overlay
  setOverlay: Dispatch<SetStateAction<Overlay>>
  /** Opens Settings on a section; `start` picks the Accounts page for adding an account or one account's settings. */
  openSettings: (section: Section, start?: Extract<Overlay, { name: 'settings' }>['start']) => void
  /** Pushes an undo for Z. */
  remember: (undo: Undo) => void
  /** Drops an undo that can no longer run, e.g. for a message that was sent. */
  forget: (undo: Undo) => void
  undoLast: () => Promise<void>
}

const ScreenContext = createContext<Screen | null>(null)

export function useScreen(): Screen {
  const screen = useContext(ScreenContext)
  if (!screen) throw new Error('useScreen is used outside ScreenProvider')
  return screen
}

/** The accounts, settings, notify, overlay and undo helpers that most screen parts need. */
export function useShared(): Shared {
  const { accounts, accountOf, settings, setSettings, saveSettings, notify, k } = useData()
  const { setOverlay, openSettings, remember } = useScreen()
  return { accounts, accountOf, settings, setSettings, saveSettings, notify, setOverlay, openSettings, remember, k }
}

export function ScreenProvider({ children }: { children: ReactNode }) {
  const { notify } = useToasting()
  const [overlay, setOverlay] = useState<Overlay>(null)
  const undos = useRef<Undo[]>([])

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
  const screen = useMemo(() => ({ overlay, setOverlay, openSettings, remember, forget, undoLast }), [overlay, openSettings, remember, forget, undoLast])

  return <ScreenContext.Provider value={screen}>{children}</ScreenContext.Provider>
}
