import { Filter, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { SavedSearch } from './api'
import { t, tx } from './i18n'
import { savedOf } from './searches'

type Props = {
  searches: SavedSearch[]
  /** Where a saved search searches, in words: All accounts, an account, or a folder of one. */
  whereOf: (search: SavedSearch) => string
  onSave: (searches: SavedSearch[]) => void
  /** A new filter for what a search finds. */
  onFilter: (search: SavedSearch) => void
}

// One with no name takes its words for one; one with no words goes.
const cleaned = (list: SavedSearch[]) =>
  list.filter((s) => s.query.trim()).map((s) => ({ ...s, name: s.name.trim() || s.query.trim(), query: s.query.trim() }))

/**
 * Settings → Searches: the saved searches, each with its name, its words and where it searches, to change, make a filter
 * from or remove, and a new one to add. Saved as the section closes, however it closes, as Writing's snippets are.
 */
export function SearchSettings({ searches, whereOf, onSave, onFilter }: Props) {
  const [list, setList] = useState(searches)
  const latest = useRef(list)
  latest.current = list

  useEffect(() => {
    const before = JSON.stringify(cleaned(searches))
    return () => {
      const after = cleaned(latest.current)
      if (JSON.stringify(after) !== before) onSave(after)
    }
  }, [])

  const edit = (id: string, change: Partial<SavedSearch>) => setList((all) => all.map((s) => (s.id === id ? { ...s, ...change } : s)))

  return (
    <div className="searches">
      <h2>{t('Saved searches')}</h2>
      <p className="muted small">
        {tx('Save a search with {key} while searching. Saved ones show below the search field as you type, and in {palette} by their name.', {
          key: <kbd key="key">⌘S</kbd>,
          palette: <kbd key="palette">⌘K</kbd>,
        })}
      </p>
      {list.map((s) => (
        <div key={s.id} className="saved-search-edit">
          <input aria-label={t('Name')} value={s.name} onChange={(e) => edit(s.id, { name: e.target.value })} placeholder={t('Name')} />
          <button className="icon" title={t('Make a filter from this search')} aria-label={t('Make a filter from {name}', { name: s.name || s.query })} disabled={!s.query.trim()} onClick={() => onFilter({ ...s, query: s.query.trim() })}>
            <Filter size={15} />
          </button>
          <button className="icon" title={t('Remove')} aria-label={t('Remove {name}', { name: s.name || s.query })} onClick={() => setList((all) => all.filter((o) => o.id !== s.id))}>
            <Trash2 size={15} />
          </button>
          <input className="query" aria-label={t('Search for')} value={s.query} onChange={(e) => edit(s.id, { query: e.target.value })} placeholder="from:anna has:attachment" spellCheck={false} />
          <span className="muted small where">{t('In {place}', { place: whereOf(s) })}</span>
        </div>
      ))}
      <button className="ghost" onClick={() => setList((all) => [...all, savedOf(all, '', '', {})])}>
        <Plus size={15} /> {t('Add search')}
      </button>
    </div>
  )
}
