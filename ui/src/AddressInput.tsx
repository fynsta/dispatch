import { useEffect, useState, type KeyboardEvent } from 'react'
import { api, formatPerson, type Contact, type DirectoryPerson } from './api'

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

/** A recipients field: comma-separated addresses, with people suggested as you type, and then whom the company directories have. */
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

  useEffect(() => {
    loadContacts().then(setPeople)
  }, [])

  const cut = value.lastIndexOf(',') + 1
  const typed = value.slice(cut)
  const term = typed.trim()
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
    onChange(`${value.slice(0, cut)}${cut ? ' ' : ''}${formatPerson(c)}, `)
    setOpen(false)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!matches.length) return
    if (e.key === 'ArrowDown') setIndex((i) => (i + 1) % matches.length)
    else if (e.key === 'ArrowUp') setIndex((i) => (i - 1 + matches.length) % matches.length)
    else if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') pick(matches[index])
    else if (e.key === 'Escape') setOpen(false)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <span className="address">
      <input
        value={value}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => (onChange(e.target.value), setOpen(true), setIndex(0))}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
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
