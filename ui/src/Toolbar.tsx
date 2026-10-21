import { Check, Minus } from 'lucide-react'
import type { ReactNode } from 'react'

/** A button in the toolbar: an icon, named with its key in the tooltip. */
export function Action({
  icon,
  label,
  keys,
  disabled,
  className,
  onClick,
}: {
  icon: ReactNode
  label: string
  keys?: string
  disabled?: boolean
  className?: string
  onClick: () => void
}) {
  return (
    <button className={className ? `icon ${className}` : 'icon'} title={keys ? `${label}  ${keys}` : label} aria-label={label} disabled={disabled} onClick={onClick}>
      {icon}
    </button>
  )
}

/** The box that picks every conversation in the list, or with some picked clears them, as Gmail's does. */
export function PickAll({ picked, total, onPick, onClear }: { picked: number; total: number; onPick: () => void; onClear: () => void }) {
  const all = total > 0 && picked === total
  return (
    <button
      className="pick-all"
      role="checkbox"
      aria-checked={all ? true : picked ? 'mixed' : false}
      aria-label="Select all"
      title={picked ? 'Clear  Esc' : 'Select all  ⌘A'}
      disabled={!total}
      onClick={picked ? onClear : onPick}
    >
      <span className="box">{all ? <Check size={11} strokeWidth={3} /> : picked ? <Minus size={11} strokeWidth={3} /> : null}</span>
    </button>
  )
}
