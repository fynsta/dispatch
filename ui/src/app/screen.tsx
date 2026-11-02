import { createContext, useCallback, useContext, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { t } from '../i18n'
import type { Section } from '../settings/Settings'
import { useData } from './data'
import type { Overlay, Shared, Undo } from './shared'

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
