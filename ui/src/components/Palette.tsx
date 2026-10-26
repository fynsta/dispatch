import { Check, Minus, Search } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { commandRan } from '../focusBack'
import { english, t, tx } from '../i18n'
import { shown } from '../keys'
import { plain, rank } from '../meaning'

/**
 * `swatch` shows a color before the label (null: a ring, for none). `checked` shows whether what it names is on, as a label is on the conversations it labels: on all, on some, or on none. `also`: words it is looked for by that it doesn't show.
 * `shown`: the label as drawn, where it differs from its text, as `named` makes it.
 */
export type Command = { id: string; label: string; shown?: ReactNode; group: string; also?: string; keys?: string; checked?: boolean | 'some'; swatch?: string | null; danger?: boolean; run: () => void }

/**
 * A command's label in the language shown, with the names it holds filled in (a list's, a feed's, a person's, a name
 * typed for something new): in italics where it is drawn, plain in the text it is found and read by. `rest` fills in
 * what is no name, such as a time, as it is. Every label that names something is made so.
 */
export function named(text: string, names: Record<string, string>, rest: Record<string, string> = {}): Pick<Command, 'label' | 'shown'> {
  const parts = { ...rest, ...Object.fromEntries(Object.entries(names).map(([key, name]) => [key, <em key={key}>{name}</em>])) }
  return { label: t(text, { ...rest, ...names }), shown: tx(text, parts) }
}

const PICKS = 'dispatch.palette.picks'

/** What was run after what was typed, last last, in each palette by its placeholder: [palette, typed, command ID]. */
function picks(): [string, string, string][] {
  try {
    const kept = JSON.parse(localStorage.getItem(PICKS) ?? '[]')
    return Array.isArray(kept) ? kept : []
  } catch {
    return []
  }
}

function remember(palette: string, typed: string, id: string) {
  const kept = picks().filter(([p, q]) => p !== palette || q !== typed)
  try {
    localStorage.setItem(PICKS, JSON.stringify([...kept, [palette, typed, id]].slice(-200)))
  } catch {
    // Without storage, the palette doesn't learn.
  }
}

/**
 * ⌘K: every action and folder, found by typing a few letters of its name, or a word for what it does (`meaning.ts`):
 * "export" finds Save as .eml. V uses it to pick a folder to move to.
 * With `typed`, what is typed can be a command of its own, such as a new folder by that name, after those it matches; or,
 * as a string, why it can't be, shown in its place, which ↵ doesn't run.
 * Labels and groups come in the language shown, and typing matches them as they show, or in English.
 * What was run after typing something comes first the next time it is typed, or the start of it.
 * VoiceOver hears a dialog whose field is a combobox, and in its list the option ↑ and ↓ are on, with how far down it is.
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
  typed?: (text: string) => Command | string | null
  onClose: () => void
}) {
  const [text, setText] = useState(initial)
  const [chosen, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const query = plain(text).trim().replace(/\s+/g, ' ')
  const asTyped = typed && text.trim() ? typed(text.trim()) : null
  const own = typeof asTyped === 'string' ? null : asTyped
  const refused = typeof asTyped === 'string' ? asTyped : null
  // Told apart by its placeholder in English, so a language switched to doesn't forget what it learned.
  const [palette] = useState(() => english(placeholder))
  const [learned] = useState(picks)
  // The command last run after this, or after what this starts, of three letters or more.
  const pickedFor = (q: string) =>
    q && (learned.findLast(([p, typed]) => p === palette && typed === q) ?? (q.length >= 3 ? learned.findLast(([p, typed]) => p === palette && typed.startsWith(q)) : undefined))?.[2]
  const picked = pickedFor(query)
  const found = rank(commands, text, (c) => ({ name: c.label, group: c.group, also: c.also })).toSorted((a, b) => Number(b.item.id === picked) - Number(a.item.id === picked))
  const matches = [...found.map((f) => f.item), ...(own ? [own] : [])]
  // The one chosen, kept in the list as it shrinks under it.
  const index = Math.min(chosen, Math.max(0, matches.length - 1))
  const via = new Map(found.map((f) => [f.item.id, f.via]))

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
    if (query && command !== own) remember(palette, query, command.id)
    commandRan(list.current)
    onClose()
    command.run()
  }

  function onKeyDown(e: KeyboardEvent) {
    // Keys of an input method's composition are its own: ↵ takes the candidate, ↑ and ↓ choose one, Esc drops it.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'ArrowDown') setIndex(Math.min(index + 1, matches.length - 1))
    else if (e.key === 'ArrowUp') setIndex(Math.max(index - 1, 0))
    else if (e.key === 'Enter') run(matches[index])
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label={placeholder} onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <Search size={16} />
          <input
            ref={input}
            autoFocus
            role="combobox"
            aria-label={placeholder}
            aria-expanded
            aria-controls={`${id}list`}
            aria-autocomplete="list"
            aria-activedescendant={matches.length ? `${id}${index}` : undefined}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={placeholder}
          />
        </label>
        <div className="palette-list" ref={list} id={`${id}list`} role="listbox" aria-label={placeholder}>
          {matches.map((c, i) => (
            <div
              key={c.id}
              id={`${id}${i}`}
              className="palette-item"
              role="option"
              aria-selected={i === index}
              aria-checked={c.checked === undefined ? undefined : c.checked === 'some' ? 'mixed' : c.checked}
              data-selected={i === index || undefined}
              onMouseEnter={() => setIndex(i)}
              onClick={() => run(c)}
            >
              {c.checked !== undefined && (
                <span className="check" data-on={c.checked || undefined}>
                  {c.checked === true ? <Check size={13} strokeWidth={3} /> : c.checked === 'some' ? <Minus size={13} strokeWidth={3} /> : null}
                </span>
              )}
              {c.swatch !== undefined && <span className="dot" style={c.swatch ? { background: c.swatch } : undefined} data-none={!c.swatch || undefined} />}
              <span>{c.shown ?? c.label}</span>
              <span className="muted small">{via.get(c.id) ? `${c.group} · ${via.get(c.id)}` : c.group}</span>
              {c.keys && <kbd>{shown(c.keys)}</kbd>}
            </div>
          ))}
          {refused ? (
            <div className="palette-item muted" role="option" aria-selected={false} aria-disabled>
              <span>{refused}</span>
            </div>
          ) : (
            !matches.length && (
              <div className="palette-item muted" role="option" aria-selected={false} aria-disabled>
                {typed ? t('Type a name') : t('No match')}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}
