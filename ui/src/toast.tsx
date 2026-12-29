import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Send } from 'lucide-react'
import { t } from './i18n'
import { SECOND_MS } from '../../server/text/dates.ts'

type Action = { label: string; run: () => void }
type Shown = { text: string; undo?: boolean; sent?: boolean; action?: Action; leaving?: boolean } | null

const FADING = 180
const OFFERED = 60 * SECOND_MS
export type Toasting = {
  notify: (text: string, undo?: boolean, duration?: number) => void
  notifySent: (text: string) => void
  notifyAfter: (text: string) => void
  offer: (text: string, action: Action) => void
  clearToast: () => void
}

const ShownContext = createContext<Shown>(null)
const ToastingContext = createContext<Toasting | null>(null)

let notifying: Toasting['notify'] | undefined

export const notifyWindow = (text: string) => notifying?.(text)

export const failed = (notify: Toasting['notify']) => (e: unknown) => notify((e as Error).message)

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
      if (text) show({ text }, 5 * SECOND_MS)
    }
    return {
      notify: (text: string, undo = false, duration?: number) => show({ text, undo }, duration),
      notifySent: (text: string) => show({ text, sent: true }),
      notifyAfter: (text: string) => (showing.current ? (next.current = text) : show({ text }, 5 * SECOND_MS)),
      offer: (text: string, action: Action) => show({ text, action }, OFFERED),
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
      {shown.action && <button onClick={shown.action.run}>{shown.action.label}</button>}
    </div>
  )
}
