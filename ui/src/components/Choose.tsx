import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { has } from '../../../server/text/fold.ts'
import { composingKey } from '../keys'
import { useListKeys } from '../listKeys'
import { Dialog } from './Dialog'

/** One of the answers `Choose` offers; `hint` shows after the label, such as the time "Tomorrow" stands for. */
export type Option<T> = { label: string; value: T; hint?: string }

/**
 * A picker in the palette's place: `options` filtered by what is typed, with what `read` makes of the typed text listed
 * first. ↑ and ↓ move, ↵ picks, Esc closes. `nothing` is shown when no option matches and the text can't be read.
 */
export function Choose<T>({
  icon,
  label,
  placeholder,
  options,
  read,
  nothing,
  onPick,
  onClose,
}: {
  icon: ReactNode
  label: string
  placeholder: string
  options: Option<T>[]
  read: (typed: string) => Option<T> | null
  nothing: string | ((typed: string) => string)
  onPick: (value: T) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const term = text.trim()
  const typed = term ? read(term) : null
  const listed = [...(typed ? [{ ...typed, typed: true }] : []), ...options.filter((o) => has(o.label, term) && !(typed && o.value === typed.value))]
  const move = useListKeys({ count: listed.length, index, onIndex: setIndex, list })

  useEffect(() => setIndex(0), [text])

  function pick(option?: Option<T>) {
    if (!option) return
    onClose()
    onPick(option.value)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (e.key === 'Enter') pick(listed[index])
    else if (e.key === 'Escape') onClose()
    else if (!move(e)) return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <Dialog high className="palette" label={label} onClose={onClose} onKeyDown={onKeyDown}>
      <label className="palette-input">
        {icon}
        <input autoFocus aria-label={label} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} />
      </label>
      <div className="palette-list" ref={list}>
        {listed.map((o, i) => (
          <div key={'typed' in o ? 'typed' : o.label} className="palette-item" data-selected={i === index || undefined} onMouseEnter={() => setIndex(i)} onClick={() => pick(o)}>
            <span>{o.label}</span>
            {!('typed' in o) && o.hint && <span className="muted small">{o.hint}</span>}
          </div>
        ))}
        {!listed.length && <div className="palette-item muted">{typeof nothing === 'string' ? nothing : nothing(term)}</div>}
      </div>
    </Dialog>
  )
}
