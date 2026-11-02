import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { composingKey } from '../keys'
import { Dialog } from './Dialog'

/** How a quick line was sent: ↵, ⌘↵ or Tab. */
export type Sent = 'enter' | 'command' | 'tab'

/**
 * Something new in one line, as the palette shows it, read as it is typed (`children`, above `hint`): ↵, ⌘↵ and Tab
 * each `onSend` it, and what that throws shows in the hint's place until the line changes; Esc closes. Without `hint`
 * there is nothing to send to, and `children` say why.
 */
export function QuickLine({
  className,
  icon,
  label,
  placeholder,
  text,
  selected,
  hint,
  onText,
  onSend,
  onClose,
  children,
}: {
  className: string
  icon: ReactNode
  label: string
  placeholder: string
  text: string
  /** Whether what the line starts with is selected, so typing replaces it. */
  selected?: boolean
  /** The keys that send it, given ↵'s, which turns to a spinner while it goes. */
  hint?: (enter: ReactNode) => ReactNode
  onText: (text: string) => void
  onSend: (how: Sent) => Promise<void> | void
  onClose: () => void
  children: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function send(how: Sent) {
    if (busy || !hint) return
    setBusy(true)
    setError(null)
    try {
      await onSend(how)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (e.key === 'Enter') send(e.metaKey || e.ctrlKey ? 'command' : 'enter')
    else if (e.key === 'Tab' && !e.shiftKey) send('tab')
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <Dialog high className={`palette ${className}`} label={label} onClose={onClose} onKeyDown={onKeyDown}>
      <label className="palette-input">
        {icon}
        <input
          autoFocus
          aria-label={label}
          value={text}
          disabled={busy}
          onFocus={selected ? (e) => e.currentTarget.select() : undefined}
          onChange={(e) => (onText(e.target.value), setError(null))}
          placeholder={placeholder}
        />
      </label>
      <div className="palette-list">
        {children}
        {error ? (
          <div className="palette-item danger" role="alert">
            {error}
          </div>
        ) : (
          hint && (
            <div className="palette-item muted small">
              <span>{hint(busy ? <span key="enter" className="spinner inline" /> : <kbd key="enter">↵</kbd>)}</span>
            </div>
          )
        )}
      </div>
    </Dialog>
  )
}

/** What a quick line reads, as it is typed: a dot in the color of where it goes, what it is called, and the rest. */
export function QuickRead({ color, what, children }: { color: string; what: ReactNode; children: ReactNode }) {
  return (
    <div className="palette-item quick-line-read" aria-live="polite">
      <span className="dot" style={{ background: color }} />
      <span className="quick-line-what">{what}</span>
      {children}
    </div>
  )
}
