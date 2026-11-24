import type { KeyboardEvent, ReactNode } from 'react'
import { useWork } from '../useWork'
import { PaletteFrame } from './Palette'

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
  const { busy, error, setError, run } = useWork()

  function send(how: Sent) {
    if (busy || !hint) return
    run(async () => onSend(how))
  }

  function sendKey(e: KeyboardEvent) {
    if (e.key === 'Enter') send(e.metaKey || e.ctrlKey ? 'command' : 'enter')
    else if (e.key === 'Tab' && !e.shiftKey) send('tab')
    else return false
    return true
  }

  return (
    <PaletteFrame
      className={className}
      label={label}
      icon={icon}
      field={{
        value: text,
        disabled: busy,
        onFocus: selected ? (e) => e.currentTarget.select() : undefined,
        onChange: (e) => (onText(e.target.value), setError(null)),
        placeholder,
      }}
      onKey={sendKey}
      onClose={onClose}
    >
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
    </PaletteFrame>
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
