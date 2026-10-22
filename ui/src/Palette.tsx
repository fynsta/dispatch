import { Check, Minus, Search } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { t } from './i18n'
import { shown } from './keys'

/** `swatch` shows a color before the label (null: a ring, for none). `checked` shows whether what it names is on, as a label is on the conversations it labels: on all, on some, or on none. */
export type Command = { id: string; label: string; group: string; keys?: string; checked?: boolean | 'some'; swatch?: string | null; danger?: boolean; run: () => void }

/**
 * ⌘K: every action and folder, found by typing a few letters of its name. V uses it to pick a folder to move to.
 * With `typed`, what is typed can be a command of its own, such as a new folder by that name, after those it matches.
 * Labels and groups come in the language shown, and typing matches them as they show.
 */
export function Palette({
  commands,
  initial = '',
  placeholder = t('Type a command or folder…'),
  typed,
  onClose,
}: {
  commands: Command[]
  initial?: string
  placeholder?: string
  typed?: (text: string) => Command | null
  onClose: () => void
}) {
  const [text, setText] = useState(initial)
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const terms = text.toLowerCase().split(/\s+/).filter(Boolean)
  const own = typed && text.trim() ? typed(text.trim()) : null
  // A command whose name starts with what is typed comes first: “move folder” is Move folder before Move to folder.
  const typedText = terms.join(' ')
  const starts = (c: Command) => (typedText && c.label.toLowerCase().startsWith(typedText) ? 0 : 1)
  const found = commands.filter((c) => terms.every((term) => `${c.label} ${c.group}`.toLowerCase().includes(term)))
  const matches = [...found.toSorted((a, b) => starts(a) - starts(b)), ...(own ? [own] : [])]

  useEffect(() => {
    setIndex(0)
  }, [text])
  // A name asked for starts as it was, picked, so typing replaces it.
  useEffect(() => {
    if (typed) input.current?.select()
  }, [])
  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  function run(command?: Command) {
    if (!command) return
    onClose()
    command.run()
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, matches.length - 1))
    else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0))
    else if (e.key === 'Enter') run(matches[index])
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <Search size={16} />
          <input ref={input} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} />
        </label>
        <div className="palette-list" ref={list}>
          {matches.map((c, i) => (
            <div key={c.id} className="palette-item" data-selected={i === index || undefined} onMouseEnter={() => setIndex(i)} onClick={() => run(c)}>
              {c.checked !== undefined && (
                <span className="check" data-on={c.checked || undefined}>
                  {c.checked === true ? <Check size={13} strokeWidth={3} /> : c.checked === 'some' ? <Minus size={13} strokeWidth={3} /> : null}
                </span>
              )}
              {c.swatch !== undefined && <span className="dot" style={c.swatch ? { background: c.swatch } : undefined} data-none={!c.swatch || undefined} />}
              <span>{c.label}</span>
              <span className="muted small">{c.group}</span>
              {c.keys && <kbd>{shown(c.keys)}</kbd>}
            </div>
          ))}
          {!matches.length && <div className="palette-item muted">{typed ? t('Type a name') : t('No match')}</div>}
        </div>
      </div>
    </div>
  )
}
