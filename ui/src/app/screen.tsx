import { createContext, useCallback, useContext, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { t } from '../i18n'
import type { Section } from '../settings/Settings'
import { useData } from './data'
import type { Overlay, Shared, Undo } from './shared'

/*
 * What sits over the screen, and what Z takes back: the dialog, menu or palette open (`overlay`), and the undos, newest
 * last. Every part of the screen opens an overlay or remembers an undo here (`useScreen`).
 */

export type Screen = {
  overlay: Overlay
  setOverlay: Dispatch<SetStateAction<Overlay>>
  /** Opens Settings on a section, and Accounts on adding one or on one account's settings. */
  openSettings: (section: Section, start?: Extract<Overlay, { name: 'settings' }>['start']) => void
  /** Notes something Z can take back. */
  remember: (undo: Undo) => void
  /** Drops an undo that can no longer be run, as for a message that was sent. */
  forget: (undo: Undo) => void
  undoLast: () => Promise<void>
}

const ScreenContext = createContext<Screen | null>(null)

export function useScreen(): Screen {
  const screen = useContext(ScreenContext)
  if (!screen) throw new Error('useScreen is used outside ScreenProvider')
  return screen
}

/** What every part of the screen is handed: the accounts, the settings, and how to say, ask and undo. */
export function useShared(): Shared {
  const { accounts, settings, setSettings, saveSettings, notify, k } = useData()
  const { setOverlay, openSettings, remember } = useScreen()
  return { accounts, settings, setSettings, saveSettings, notify, setOverlay, openSettings, remember, k }
}

export function ScreenProvider({ children }: { children: ReactNode }) {
  const { notify } = useData()
  const [overlay, setOverlay] = useState<Overlay>(null)
  const undos = useRef<Undo[]>([])

  const openSettings = useCallback<Screen['openSettings']>((section, start) => setOverlay({ name: 'settings', section, start }), [])
  const remember = useCallback((undo: Undo) => void (undos.current = [...undos.current.slice(-19), undo]), [])
  const forget = useCallback((undo: Undo) => void (undos.current = undos.current.filter((u) => u !== undo)), [])
  async function undoLast() {
    const undo = undos.current.pop()
    if (!undo) return notify(t('Nothing to undo'))
    try {
      await undo.run()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  return <ScreenContext.Provider value={{ overlay, setOverlay, openSettings, remember, forget, undoLast }}>{children}</ScreenContext.Provider>
}
