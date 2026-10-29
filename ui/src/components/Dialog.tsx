import { useEffect, useRef, type FormHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'

const FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'

/**
 * A dialog over the window, on a scrim that a click closes it by (`high` over the composer and other sheets). It takes
 * focus unless something in it already has, and Tab and ⇧Tab go round what is in it; focus goes back where it was as it
 * closes (focusBack.ts). `alert` for a question to answer, `as="form"` for one that is submitted.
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
