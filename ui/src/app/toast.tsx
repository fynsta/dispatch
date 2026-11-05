import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n'

/*
 * The toast at the bottom of the window. What it says is a context of its own, read only by `ToastLine`, so a toast
 * coming and going renders nothing else; `notify` and `clearToast` never change.
 */

type Shown = { text: string; undo?: boolean } | null
export type Toasting = {
  /** Shows `text` for `duration` ms, with Undo when `undo` is set. */
  notify: (text: string, undo?: boolean, duration?: number) => void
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
  const notify = useCallback((text: string, undo = false, duration = 3500) => {
    setShown({ text, undo })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setShown(null), duration)
  }, [])
  const clearToast = useCallback(() => setShown(null), [])
  useEffect(() => () => clearTimeout(timer.current), [])
  const toasting = useMemo(() => ({ notify, clearToast }), [notify, clearToast])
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
    <div className="toast" role="status">
      {shown.text}
      {shown.undo && (
        <button onClick={() => (clearToast(), undo())}>
          {t('Undo')} {undoKey}
        </button>
      )}
    </div>
  )
}
