import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { api, formatPerson, type Contact, type DirectoryPerson } from './api'
import { isAddress, recipients } from './drafts'
import { t } from './i18n'

/** Where the recipients that show as chips end: just after the last comma, semicolon or line break outside quotes and <…>. */
function chipsEnd(line: string) {
  let end = 0
  let quoted = false
  let angled = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"' && !angled) quoted = !quoted
    else if (c === '<' && !quoted) angled = true
    else if (c === '>' && !quoted) angled = false
    else if (!quoted && !angled && /[,;\n]/.test(c)) end = i + 1
  }
  return end
}

/** Recipients written back as the field keeps them, each followed by a comma. */
const listed = (entries: string[]) => entries.map((e) => `${e}, `).join('')

/** What a chip shows: the name, or the address when there is none; and the address, shown on hover. */
function chipOf(entry: string) {
  const named = entry.match(/^\s*"?([^"<]*?)"?\s*<([^>]*)>\s*$/)
  return named?.[1] ? { name: named[1], address: named[2].trim() } : { name: entry, address: named?.[2].trim() ?? entry }
}

// The people to suggest, fetched once and again after ten minutes.
let contacts: { at: number; list: Promise<Contact[]> } | null = null
function loadContacts() {
  if (!contacts || contacts.at < Date.now() - 10 * 60_000) {
    contacts = { at: Date.now(), list: api<Contact[]>('contacts').catch(() => ((contacts = null), [])) }
  }
  return contacts.list
}

/** People whose name has a word starting with `text`, or whose address does; names and addresses that start with it come first. */
export function suggest(list: Contact[], text: string, taken: string) {
  const term = text.trim().toLowerCase()
  if (!term) return []
  const rank = (c: Contact) => {
    const name = c.name.toLowerCase()
    if (name.startsWith(term) || c.address.startsWith(term)) return 0
    if (name.split(/[\s.,'-]+/).some((word) => word.startsWith(term))) return 1
    return term.length > 2 && c.address.includes(term) ? 2 : -1
  }
  return list
    .map((c) => ({ c, rank: rank(c) }))
    .filter(({ c, rank }) => rank >= 0 && !taken.includes(c.address))
    .sort((a, b) => a.rank - b.rank || b.c.weight - a.c.weight)
    .slice(0, 6)
    .map(({ c }) => c)
}

/**
 * A recipients field: comma-separated addresses, each before the last comma shown as a chip, with people suggested as you
 * type, and then whom the company directories have. A semicolon or a line pasted separates them as a comma does.
 */
export function AddressInput({
  value,
  onChange,
  autoFocus,
  label,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  autoFocus?: boolean
  label?: string
  placeholder?: string
}) {
  const [people, setPeople] = useState<Contact[]>([])
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(Boolean(autoFocus))

  useEffect(() => {
    loadContacts().then(setPeople)
  }, [])

  const cut = chipsEnd(value)
  const chips = recipients(value.slice(0, cut))
  const typed = value.slice(cut)
  const term = typed.trim()
  // Away from the field, what was typed shows as a chip too, without the draft changing for it.
  const shown = focused || !term ? chips : [...chips, term]
  const left = focused ? typed.trimStart() : ''
  // The directories are asked once typing pauses; the server answers none where there are no directories.
  const [found, setFound] = useState<{ term: string; people: Contact[] }>({ term: '', people: [] })
  useEffect(() => {
    if (!open || term.length < 2 || term.includes('@') || found.term === term) return
    let current = true
    const timer = setTimeout(() => {
      api<DirectoryPerson[]>(`directory?q=${encodeURIComponent(term)}`)
        .then((list) => current && setFound({ term, people: list.map((p) => ({ name: p.name, address: p.addresses[0], weight: 0 })) }))
        .catch(() => {})
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [open, term])
  const taken = value.slice(0, cut).toLowerCase()
  const known = open ? suggest(people, typed, taken) : []
  const matches = open
    ? [...known, ...(found.term === term ? found.people.filter((p) => !taken.includes(p.address) && !known.some((k) => k.address === p.address)) : [])].slice(0, 8)
    : []

  function pick(c: Contact) {
    onChange(listed([...chips, formatPerson(c)]))
    setOpen(false)
  }

  /** The text in the field changed: what has a separator after it becomes chips, and the rest stays to be typed on. */
  function type(text: string) {
    const line = value.slice(0, cut) + text
    const end = chipsEnd(line)
    onChange(end > cut ? listed(recipients(line.slice(0, end).replace(/\n/g, ','))) + line.slice(end).trimStart() : line)
  }

  /** What is typed becomes a chip, if there is anything. */
  function settle() {
    if (term) onChange(listed([...chips, term]))
  }

  /** Lines pasted separate addresses, which a one-line field would run together. */
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text/plain')
    if (!/[,;\n]/.test(text.trim())) return
    e.preventDefault()
    const field = e.currentTarget
    type(`${typed.slice(0, field.selectionStart ?? typed.length)}${text.trim()}${typed.slice(field.selectionEnd ?? typed.length)}\n`)
  }

  function remove(i: number) {
    onChange(listed(shown.filter((_, n) => n !== i)) + left)
  }

  /** A chip goes back into the field, to be changed there; what was typed becomes a chip in its place. */
  function edit(i: number) {
    onChange(listed([...shown.filter((_, n) => n !== i), ...(focused && term ? [term] : [])]) + shown[i])
    input.current?.focus()
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const field = e.currentTarget
    if (!matches.length) {
      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && term) settle()
      else if (e.key === 'Backspace' && chips.length && field.selectionStart === 0 && field.selectionEnd === 0) remove(chips.length - 1)
      else return
    } else if (e.key === 'ArrowDown') setIndex((i) => (i + 1) % matches.length)
    else if (e.key === 'ArrowUp') setIndex((i) => (i - 1 + matches.length) % matches.length)
    else if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') pick(matches[index])
    else if (e.key === 'Escape') setOpen(false)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <span className="address">
      {shown.map((entry, i) => {
        const chip = chipOf(entry)
        return (
          <span key={`${i} ${entry}`} className="recipient" title={chip.address} aria-invalid={!isAddress(entry) || undefined} onDoubleClick={() => edit(i)}>
            <span className="recipient-name">{chip.name}</span>
            {/* Not a <button>: the first one in the field's <label> would be what clicking the label presses. */}
            <span role="button" className="recipient-remove" aria-label={t('Remove {address}', { address: chip.address })} onMouseDown={(e) => e.preventDefault()} onClick={(e) => (e.preventDefault(), remove(i))}>
              ×
            </span>
          </span>
        )
      })}
      <input
        ref={input}
        value={left}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={shown.length ? undefined : placeholder}
        spellCheck={false}
        onChange={(e) => (type(e.target.value), setOpen(true), setIndex(0))}
        onPaste={paste}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => (setOpen(false), setFocused(false))}
      />
      {matches.length > 0 && (
        <span className="suggestions" role="listbox">
          {matches.map((c, i) => (
            <span
              key={c.address}
              role="option"
              aria-selected={i === index}
              className="suggestion"
              data-selected={i === index || undefined}
              onMouseDown={(e) => (e.preventDefault(), pick(c))}
              onMouseEnter={() => setIndex(i)}
            >
              <span>{c.name || c.address}</span>
              {c.name && <span className="muted">{c.address}</span>}
            </span>
          ))}
        </span>
      )}
    </span>
  )
}
