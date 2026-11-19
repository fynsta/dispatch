import { X } from 'lucide-react'
import { useEffect, useRef, type FormHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '../i18n'
import { titled } from '../keys'

/** A sheet's ✕ in its top corner, which Esc presses too. */
export function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="icon close" onClick={onClick} title={titled(t('Close'), 'Esc')} aria-label={t('Close')}>
      <X size={16} />
    </button>
  )
}

const FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'

/**
 * Modal dialog on a scrim that closes on click (`high` stacks it over the composer and other sheets). Takes focus
 * unless something inside already has it, traps Tab, and returns focus on close (focusBack.ts). `alert` is for
 * questions that need an answer, `as="form"` for submitted ones.
 */
export function Dialog({
  as: Tag = 'div',
  label,
  alert,
  high,
  className,
  onClose,
  onKeyDown,
  children,
  ...props
}: {
  as?: 'div' | 'form'
  label: string
  alert?: boolean
  high?: boolean
  className: string
  onClose: () => void
  children: ReactNode
} & Omit<FormHTMLAttributes<HTMLElement>, 'className' | 'children' | 'role' | 'aria-label'>) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus({ preventScroll: true })
  }, [])

  function keepFocus(e: KeyboardEvent<HTMLElement>) {
    onKeyDown?.(e)
    if (e.key !== 'Tab' || e.defaultPrevented || !box.current) return
    const stops = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !(el as HTMLButtonElement).disabled && (el.checkVisibility?.() ?? true))
    const [first, last] = [stops[0], stops.at(-1)]
    const at = document.activeElement
    if (!first || !last) return e.preventDefault()
    if (e.shiftKey && (at === first || at === box.current)) (e.preventDefault(), last.focus())
    else if (!e.shiftKey && at === last) (e.preventDefault(), first.focus())
  }

  return (
    <div className={high ? 'scrim high' : 'scrim'} onMouseDown={onClose}>
      <Tag
        ref={box as never}
        className={`${className} dialog`}
        role={alert ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={keepFocus}
        {...props}
      >
        {children}
      </Tag>
    </div>
  )
}
