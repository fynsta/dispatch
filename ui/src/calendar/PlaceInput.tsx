import { useState, type KeyboardEvent } from 'react'
import { composingKey } from '../keys'
import { useListKeys } from '../listKeys'
import { useCalled } from '../useCalled'

/** The editor's place field, with place suggestions while typing; ↵ or Tab accepts the highlighted one. */
export function PlaceInput({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder: string }) {
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const [found, setFound] = useState<{ term: string; places: string[] }>({ term: '', places: [] })
  const term = value.trim()

  // Debounced: fetch once typing pauses.
  const asking = open && term && found.term !== term ? term : null
  useCalled('GET /api/places', asking ? [{ q: asking }] : null, [asking], (places) => setFound({ term: asking!, places }), { delay: 150 })
  const matches = open && found.term === term ? found.places : []
  const move = useListKeys({ count: matches.length, index, onIndex: setIndex, wrap: true })

  function pick(place: string) {
    onChange(place)
    setOpen(false)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!matches.length || composingKey(e)) return
    if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') pick(matches[index])
    else if (e.key === 'Escape') setOpen(false)
    else if (!move(e)) return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <span className="place-field">
      <input
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => (onChange(e.target.value), setOpen(true), setIndex(0))}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      {matches.length > 0 && (
        <span className="suggestions" role="listbox">
          {matches.map((place, i) => (
            <span key={place} role="option" aria-selected={i === index} className="suggestion" data-selected={i === index || undefined} onMouseDown={(e) => (e.preventDefault(), pick(place))} onMouseEnter={() => setIndex(i)}>
              {place}
            </span>
          ))}
        </span>
      )}
    </span>
  )
}
