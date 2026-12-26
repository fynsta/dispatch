import type { KeyboardEvent, ReactNode } from 'react'
import { useWork } from '../useWork'
import { PaletteFrame } from './Palette'

export type Sent = 'enter' | 'command' | 'tab'

export function QuickLine({
  className,
  icon,
  label,
  placeholder,
  text,
  selected,
  hint,
  onKey,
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
  selected?: boolean
  hint?: (enter: ReactNode) => ReactNode
  onKey?: (e: KeyboardEvent) => boolean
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
      onKey={(e) => Boolean(onKey?.(e)) || sendKey(e)}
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

export function QuickRead({ color, what, children }: { color: string; what: ReactNode; children: ReactNode }) {
  return (
    <div className="palette-item quick-line-read" aria-live="polite">
      <span className="dot" style={{ background: color }} />
      <span className="quick-line-what">{what}</span>
      {children}
    </div>
  )
}
