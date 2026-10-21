import { Search } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

export type Command = { id: string; label: string; group: string; keys?: string; run: () => void }

/** ⌘K: every action and folder, found by typing a few letters of its name. V uses it to pick a folder to move to. */
export function Palette({
  commands,
  initial = '',
  placeholder = 'Type a command or folder…',
  onClose,
}: {
  commands: Command[]
  initial?: string
  placeholder?: string
  onClose: () => void
}) {
  const [text, setText] = useState(initial)
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const terms = text.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = commands.filter((c) => terms.every((t) => `${c.label} ${c.group}`.toLowerCase().includes(t)))

  useEffect(() => {
    setIndex(0)
  }, [text])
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
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} />
        </label>
        <div className="palette-list" ref={list}>
          {matches.map((c, i) => (
            <div key={c.id} className="palette-item" data-selected={i === index || undefined} onMouseEnter={() => setIndex(i)} onClick={() => run(c)}>
              <span>{c.label}</span>
              <span className="muted small">{c.group}</span>
              {c.keys && <kbd>{c.keys}</kbd>}
            </div>
          ))}
          {!matches.length && <div className="palette-item muted">No match</div>}
        </div>
      </div>
    </div>
  )
}
