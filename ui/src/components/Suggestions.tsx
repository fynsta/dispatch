import type { ReactNode } from 'react'

/**
 * The suggestions under a field as it is typed in: `index` is the one ↵ would take, the pointer moves it, and a click
 * picks one without taking focus from the field. The field handles its keys itself. With `id`, the list and each
 * option are named for the field's `aria-controls` and `aria-activedescendant`.
 */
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
    <span className={['suggestions', className].filter(Boolean).join(' ')} role="listbox" id={id && `${id}-list`} aria-label={label}>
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
