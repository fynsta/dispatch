import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
  /** Shows `text` once the toast showing now has gone, so it covers nothing, such as an Undo. */
  notifyAfter: (text: string) => void
  clearToast: () => void
}

const ShownContext = createContext<Shown>(null)
const ToastingContext = createContext<Toasting | null>(null)

let notifying: Toasting['notify'] | undefined

/** Shows `text` in the window's toast, for code outside a component, such as copying. */
export const notifyWindow = (text: string) => notifying?.(text)

export function useToasting(): Toasting {
  const toasting = useContext(ToastingContext)
  if (!toasting) throw new Error('useToasting is used outside ToastProvider')
  return toasting
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<Shown>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const showing = useRef(false)
  const next = useRef<string | null>(null)
  const toasting = useMemo(() => {
    function show(toast: NonNullable<Shown>, duration = 3500) {
      setShown(toast)
      showing.current = true
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        setShown((s) => s && { ...s, leaving: true })
        timer.current = setTimeout(gone, FADING)
      }, duration)
    }
    function gone() {
      setShown(null)
      showing.current = false
      const text = next.current
      next.current = null
      if (text) show({ text }, 5000)
    }
    return {
      notify: (text: string, undo = false, duration?: number) => show({ text, undo }, duration),
      notifySent: (text: string) => show({ text, sent: true }),
      notifyAfter: (text: string) => (showing.current ? (next.current = text) : show({ text }, 5000)),
      clearToast: () => (clearTimeout(timer.current), gone()),
    }
  }, [])
  useEffect(() => {
    notifying = toasting.notify
    return () => {
      clearTimeout(timer.current)
      notifying = undefined
    }
  }, [toasting])
  return (
    <ToastingContext.Provider value={toasting}>
      <ShownContext.Provider value={shown}>{children}</ShownContext.Provider>
    </ToastingContext.Provider>
  )
}

/** The toast, with Undo running `undo` when it offers it; `undoKey` shows Undo's key. */
export function ToastLine({ undo, undoKey }: { undo?: () => void; undoKey?: ReactNode }) {
  const shown = useContext(ShownContext)
  const { clearToast } = useToasting()
  if (!shown) return null
  return (
    <div className={shown.leaving ? 'toast leaving' : 'toast'} role="status">
      {shown.sent && <Send className="toast-plane" size={15} aria-hidden />}
      {shown.text}
      {shown.undo && undo && (
        <button onClick={() => (clearToast(), undo())}>
          {t('Undo')} {undoKey}
        </button>
      )}
    </div>
  )
}
