import { Clock } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { has } from '../../../server/fold.js'
import { t } from '../i18n'
import { composingKey } from '../keys'
import { describe, parse, type Choice } from '../times'

/** Picks a time: one of the usual choices, or whatever the user types, shown as it is read before it is taken. */
export function When({ title, choices, onPick, onClose }: { title: string; choices: Choice[]; onPick: (at: Date) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  const term = text.trim().toLowerCase()
  const typed = term ? parse(term) : null
  const listed: (Choice & { typed?: boolean })[] = [
    ...(typed ? [{ label: describe(typed), at: typed, typed: true }] : []),
    ...choices.filter((c) => has(c.label, term)),
  ]

  useEffect(() => {
    setIndex(0)
  }, [text])

  function pick(choice?: Choice) {
    if (!choice) return
    onClose()
    onPick(choice.at)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, listed.length - 1))
    else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0))
    else if (e.key === 'Enter') pick(listed[index])
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <Clock size={16} />
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t('{title}… or type “fri 3pm”, “in 2 hours”, “3.11.”', { title })} />
        </label>
        <div className="palette-list">
          {listed.map((c, i) => (
            <div key={c.typed ? 'typed' : c.label} className="palette-item" data-selected={i === index || undefined} onMouseEnter={() => setIndex(i)} onClick={() => pick(c)}>
              <span>{c.label}</span>
              {!c.typed && <span className="muted small">{describe(c.at)}</span>}
            </div>
          ))}
          {!listed.length && <div className="palette-item muted">{t('Not a time Dispatch can read. Try “tomorrow 9am” or “next week”.')}</div>}
        </div>
      </div>
    </div>
  )
}
