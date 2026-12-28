import type { ComponentProps, FormEvent, KeyboardEvent, ReactNode } from 'react'
import { classes } from '../classes'
import { Dialog } from './Dialog'

export function PaletteFrame({
  className,
  label,
  icon,
  field,
  move,
  onKey,
  onClose,
  onSubmit,
  children,
}: {
  className?: string
  label: string
  icon: ReactNode
  field: ComponentProps<'input'>
  move?: (e: KeyboardEvent) => boolean
  onKey?: (e: KeyboardEvent) => boolean
  onClose: () => void
  onSubmit?: (e: FormEvent) => void
  children: ReactNode
}) {
  const took = (e: KeyboardEvent) => onKey?.(e) || (e.key === 'Escape' ? (onClose(), true) : (move?.(e) ?? false))

  function onKeyDown(e: KeyboardEvent) {
    if (!took(e)) return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <Dialog as={onSubmit ? 'form' : 'div'} high className={classes('palette', className)} label={label} onClose={onClose} onKeyDown={onKeyDown} onSubmit={onSubmit}>
      <label className="palette-input">
        {icon}
        <input autoFocus aria-label={label} {...field} />
      </label>
      {children}
    </Dialog>
  )
}
