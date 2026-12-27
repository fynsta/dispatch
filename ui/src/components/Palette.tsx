import { Check, Minus, Search } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ComponentProps, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { commandRan } from '../focusBack'
import { english, t, tx } from '../i18n'
import { Kbd } from './Kbd'
import { useListKeys } from '../listKeys'
import { rank } from '../meaning'
import { clamp } from '../../../server/numbers.ts'
import { fold } from '../../../server/text/fold.ts'
import { Dialog } from './Dialog'
import { store, stored } from '../stored'

export type Command = { id: string; label: string; shown?: ReactNode; group: string; also?: string; keys?: string; checked?: boolean | 'some'; swatch?: string | null; danger?: boolean; run: () => void; other?: { label: string; run: () => void } }

export function named(text: string, names: Record<string, string>, rest: Record<string, string> = {}): Pick<Command, 'label' | 'shown'> {
  const parts = { ...rest, ...Object.fromEntries(Object.entries(names).map(([key, name]) => [key, <em key={key}>{name}</em>])) }
  return { label: t(text, { ...rest, ...names }), shown: tx(text, parts) }
}

const PICKS = 'palette.picks'

function picks(): [string, string, string][] {
  const kept = stored(PICKS)
  return Array.isArray(kept) ? kept : []
}

function remember(palette: string, typed: string, id: string) {
  const kept = picks().filter(([p, q]) => p !== palette || q !== typed)
  store(PICKS, [...kept, [palette, typed, id]].slice(-200))
}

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
  const query = fold(text).trim().replace(/\s+/g, ' ')
  const asTyped = typed && text.trim() ? typed(text.trim()) : null
  const own = typeof asTyped === 'string' ? null : asTyped
  const refused = typeof asTyped === 'string' ? asTyped : null
  const [palette] = useState(() => english(placeholder))
  const [learned] = useState(picks)
  const pickedFor = (q: string) =>
    q && (learned.findLast(([p, typed]) => p === palette && typed === q) ?? (q.length >= 3 ? learned.findLast(([p, typed]) => p === palette && typed.startsWith(q)) : undefined))?.[2]
  const picked = pickedFor(query)
  const found = useMemo(
    () => rank(commands, text, (c) => ({ name: c.label, group: c.group, also: c.also })).toSorted((a, b) => Number(b.item.id === picked) - Number(a.item.id === picked)),
    [commands, text, picked],
  )
  const matches = [...found.map((f) => f.item), ...(own ? [own] : [])]
  const index = clamp(chosen, 0, Math.max(0, matches.length - 1))
  const via = new Map(found.map((f) => [f.item.id, f.via]))

  useEffect(() => {
    setIndex(0)
  }, [text])
  useEffect(() => {
    if (typed) input.current?.select()
  }, [])
  const move = useListKeys({ count: matches.length, index, onIndex: setIndex, list })

  function run(command: Command | undefined, { altKey }: { altKey: boolean }) {
    const chosen = altKey ? command?.other : command
    if (!command || !chosen) return
    if (query && command !== own) remember(palette, query, command.id)
    commandRan(list.current)
    onClose()
    chosen.run()
  }

  return (
    <PaletteFrame
      label={placeholder}
      icon={<Search size={16} />}
      field={{
        ref: input,
        role: 'combobox',
        'aria-expanded': true,
        'aria-controls': `${id}list`,
        'aria-autocomplete': 'list',
        'aria-activedescendant': matches.length ? `${id}${index}` : undefined,
        value: text,
        onChange: (e) => setText(e.target.value),
        placeholder,
      }}
      move={move}
      onKey={(e) => e.key === 'Enter' && (run(matches[index], e), true)}
      onClose={onClose}
    >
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
            onClick={(e) => run(c, e)}
          >
            {c.checked !== undefined && (
              <span className="check" data-on={c.checked || undefined}>
                {c.checked === true ? <Check size={13} strokeWidth={3} /> : c.checked === 'some' ? <Minus size={13} strokeWidth={3} /> : null}
              </span>
            )}
            {c.swatch !== undefined && <span className="dot" style={c.swatch ? { background: c.swatch } : undefined} data-none={!c.swatch || undefined} />}
            <span>{c.shown ?? c.label}</span>
            {c.other && i === index && (
              <span className="muted small">
                {c.other.label} <Kbd keys="⌥↵" />
              </span>
            )}
            <span className="muted small">{via.get(c.id) ? `${c.group} · ${via.get(c.id)}` : c.group}</span>
            {c.keys && <Kbd keys={c.keys} />}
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
    </PaletteFrame>
  )
}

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
    <Dialog as={onSubmit ? 'form' : 'div'} high className={className ? `palette ${className}` : 'palette'} label={label} onClose={onClose} onKeyDown={onKeyDown} onSubmit={onSubmit}>
      <label className="palette-input">
        {icon}
        <input autoFocus aria-label={label} {...field} />
      </label>
      {children}
    </Dialog>
  )
}
