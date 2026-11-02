import { Check, Minus, Search } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { commandRan } from '../focusBack'
import { english, t, tx } from '../i18n'
import { composingKey, shown } from '../keys'
import { plain, rank } from '../meaning'

/**
 * `swatch` draws a color before the label (null draws a ring, meaning no color). `checked` shows whether the thing is
 * on (true, 'some' or false), e.g. a label on all, some or none of the selected conversations. `also` holds extra search
 * words that aren't shown. `shown` is the drawn label when it differs from `label`, as `named` makes it.
 */
export type Command = { id: string; label: string; shown?: ReactNode; group: string; also?: string; keys?: string; checked?: boolean | 'some'; swatch?: string | null; danger?: boolean; run: () => void }

/**
 * Builds a translated command label with names (a list, feed, person or typed name) filled in: italic in `shown`,
 * plain in `label`, which is what search and screen readers use. `rest` fills in values that aren't names, such as
 * a time. Every label that contains a name is made with this.
 */
export function named(text: string, names: Record<string, string>, rest: Record<string, string> = {}): Pick<Command, 'label' | 'shown'> {
  const parts = { ...rest, ...Object.fromEntries(Object.entries(names).map(([key, name]) => [key, <em key={key}>{name}</em>])) }
  return { label: t(text, { ...rest, ...names }), shown: tx(text, parts) }
}

const PICKS = 'dispatch.palette.picks'

/** Remembered runs, oldest first, as [palette (its English placeholder), typed text, command ID]. */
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
    // Storage unavailable: the palette just doesn't learn.
  }
}

/**
 * ⌘K: every action and folder, matched by name or by a word for what it does (`meaning.ts`; "export" finds Save as
 * .eml). V reuses it to pick a folder to move to.
 * `typed` turns the typed text into one more command after the matches (e.g. a new folder of that name), or into a
 * string saying why it can't, shown in its place and not runnable.
 * Labels match as shown or in English. The command last run for some typed text (or a prefix of it) ranks first.
 * Accessibility: a dialog whose field is a combobox, with aria-activedescendant on the highlighted option.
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
  // Keyed by the English placeholder so switching language keeps what was learned.
  const [palette] = useState(() => english(placeholder))
  const [learned] = useState(picks)
  // The command last run for this text, or for a text it starts when that has three or more letters.
  const pickedFor = (q: string) =>
    q && (learned.findLast(([p, typed]) => p === palette && typed === q) ?? (q.length >= 3 ? learned.findLast(([p, typed]) => p === palette && typed.startsWith(q)) : undefined))?.[2]
  const picked = pickedFor(query)
  const found = rank(commands, text, (c) => ({ name: c.label, group: c.group, also: c.also })).toSorted((a, b) => Number(b.item.id === picked) - Number(a.item.id === picked))
  const matches = [...found.map((f) => f.item), ...(own ? [own] : [])]
  // Clamped so the selection stays in range as the list shrinks.
  const index = Math.min(chosen, Math.max(0, matches.length - 1))
  const via = new Map(found.map((f) => [f.item.id, f.via]))

  useEffect(() => {
    setIndex(0)
  }, [text])
  // When asking for a name, select the prefilled text so typing replaces it.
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
    if (composingKey(e)) return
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
