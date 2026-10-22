import { BookmarkPlus, Search, X } from 'lucide-react'
import { useId, useState } from 'react'
import type { SavedSearch } from './api'
import { t } from './i18n'
import { titled } from './keys'
import { suggested } from './searches'

type Props = {
  text: string
  onText: (text: string) => void
  /** While AI turns words after ? into a search, the field waits. */
  asking: boolean
  placeholder: string
  searches: SavedSearch[]
  /** The saved search the list shows, left out of the suggestions; and whether there is a search to save. */
  shown?: SavedSearch
  savable: boolean
  saveKey?: string
  onSubmit: () => void
  onPick: (search: SavedSearch) => void
  onSave: () => void
  onClose: () => void
}

/**
 * The search field in the toolbar. Below it, while it has focus, the saved searches whose name or words have what is
 * typed, all of them while nothing is: ↓ and ↑ go through them, ↵ or a click opens one, and ↵ with none picked searches
 * for what is typed. The bookmark saves the search, as ⌘S does.
 */
export function SearchField({ text, onText, asking, placeholder, searches, shown, savable, saveKey, onSubmit, onPick, onSave, onClose }: Props) {
  const id = useId()
  const [focused, setFocused] = useState(true)
  const [at, setAt] = useState(-1)
  const list = focused && !asking ? suggested(searches, text, shown?.id) : []
  const picked = list[at]
  const type = (value: string) => (setAt(-1), onText(value))
  return (
    <form
      className="search"
      onSubmit={(e) => {
        e.preventDefault()
        if (picked) return (setAt(-1), onPick(picked))
        onSubmit()
      }}
    >
      <Search size={17} />
      <input
        autoFocus
        role="combobox"
        aria-label={t('Search')}
        aria-expanded={list.length > 0}
        aria-controls={`${id}-saved`}
        aria-activedescendant={picked ? `${id}-${picked.id}` : undefined}
        aria-autocomplete="list"
        value={text}
        readOnly={asking}
        aria-busy={asking || undefined}
        onChange={(e) => type(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => (setFocused(false), setAt(-1))}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return picked ? setAt(-1) : onClose()
          if (!list.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
          e.preventDefault()
          const by = e.key === 'ArrowDown' ? 1 : -1
          setAt((i) => (i + by < -1 ? list.length - 1 : i + by >= list.length ? -1 : i + by))
        }}
        placeholder={placeholder}
      />
      {savable && (
        <button type="button" className="icon small" onClick={onSave} title={titled(t('Save this search'), saveKey)} aria-label={t('Save this search')}>
          <BookmarkPlus size={14} />
        </button>
      )}
      <button type="button" className="icon small" onClick={onClose} title={`${t('Close')}  Esc`}>
        <X size={14} />
      </button>
      {list.length > 0 && (
        <div className="search-saved" role="listbox" id={`${id}-saved`} aria-label={t('Saved searches')}>
          {list.map((s, i) => (
            <div
              key={s.id}
              id={`${id}-${s.id}`}
              role="option"
              aria-selected={i === at}
              className={i === at ? 'on' : undefined}
              // Keeps the focus in the field, which a click would take.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setAt(i)}
              onClick={() => (setAt(-1), onPick(s))}
            >
              <Search size={13} />
              <span className="name">{s.name}</span>
              <span className="query">{s.query}</span>
            </div>
          ))}
        </div>
      )}
    </form>
  )
}
