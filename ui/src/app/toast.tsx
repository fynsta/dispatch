import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Send } from 'lucide-react'
import { t } from '../i18n'

/*
 * The toast at the bottom of the window. What it says is a context of its own, read only by `ToastLine`, so a toast
 * coming and going renders nothing else; `notify` and `clearToast` never change.
 */

type Shown = { text: string; undo?: boolean; sent?: boolean; leaving?: boolean } | null

const FADING = 180
export type Toasting = {
  /** Shows `text` for `duration` ms, with Undo when `undo` is set. */
  notify: (text: string, undo?: boolean, duration?: number) => void
  /** Shows `text` with a paper plane flying in, for mail that has just gone. */
  notifySent: (text: string) => void
  clearToast: () => void
}

const ShownContext = createContext<Shown>(null)
const ToastingContext = createContext<Toasting | null>(null)

export function useToasting(): Toasting {
  const toasting = useContext(ToastingContext)
  if (!toasting) throw new Error('useToasting is used outside ToastProvider')
  return toasting
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<Shown>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const show = useCallback((toast: NonNullable<Shown>, duration = 3500) => {
    setShown(toast)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setShown((s) => s && { ...s, leaving: true })
      timer.current = setTimeout(() => setShown(null), FADING)
    }, duration)
  }, [])
  const toasting = useMemo(
    () => ({
      notify: (text: string, undo = false, duration?: number) => show({ text, undo }, duration),
      notifySent: (text: string) => show({ text, sent: true }),
      clearToast: () => setShown(null),
    }),
    [show],
  )
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <ToastingContext.Provider value={toasting}>
      <ShownContext.Provider value={shown}>{children}</ShownContext.Provider>
    </ToastingContext.Provider>
  )
}

/** The toast, with Undo running `undo` when it offers it; `undoKey` shows Undo's key. */
export function ToastLine({ undo, undoKey }: { undo: () => void; undoKey: ReactNode }) {
  const shown = useContext(ShownContext)
  const { clearToast } = useToasting()
  if (!shown) return null
  return (
    <div className={shown.leaving ? 'toast leaving' : 'toast'} role="status">
      {shown.sent && <Send className="toast-plane" size={15} aria-hidden />}
      {shown.text}
      {shown.undo && (
        <button onClick={() => (clearToast(), undo())}>
          {t('Undo')} {undoKey}
        </button>
      )}
    </div>
  )
}
