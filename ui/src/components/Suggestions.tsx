import type { ReactNode } from 'react'
import { fadesOut } from '../fadesOut'
import { classes } from '../classes'

export function Suggestions<T>({
  items,
  index,
  keyOf,
  onIndex,
  onPick,
  id,
  label,
  className,
  children,
}: {
  items: T[]
  index: number
  keyOf: (item: T) => string
  onIndex: (index: number) => void
  onPick: (item: T) => void
  id?: string
  label?: string
  className?: string
  children: (item: T) => ReactNode
}) {
  if (!items.length) return null
  return (
    <span ref={fadesOut} className={classes('suggestions popover', className)} role="listbox" id={id && `${id}-list`} aria-label={label}>
      {items.map((item, i) => (
        <span
          key={keyOf(item)}
          id={id && `${id}-${i}`}
          role="option"
          aria-selected={i === index}
          className="suggestion"
          data-selected={i === index || undefined}
          onMouseDown={(e) => (e.preventDefault(), onPick(item))}
          onMouseEnter={() => onIndex(i)}
        >
          {children(item)}
        </span>
      ))}
    </span>
  )
}
