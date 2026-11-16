import { Bell, BellOff, Filter, GripVertical, Plus, Search, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { t, tx } from '../i18n'
import { shown, useKey } from '../keys'
import { system } from '../platform'
import { savedOf, splittable, viewOf } from '../mail/searches'
import { Choice, Group, Switch } from '../components/Controls'
import type { SectionEntry } from './sections'
import type { SavedSearch, Settings } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

export const searchesSection: SectionEntry = {
  id: 'searches',
  label: phrase('Searches'),
  icon: Search,
  find: [
    { label: phrase('Saved searches'), also: 'filters' },
    { label: phrase('Splits of the inbox'), also: 'split inbox tabs' },
  ],
}

// Tooltips for a split's bell, naming where each system shows Dispatch's unread count.
const NOTIFIED = {
  mac: phrase('Tells of new mail, and counts in the Dock'),
  windows: phrase('Tells of new mail, and shows on the taskbar'),
  linux: phrase('Tells of new mail, and counts in the launcher'),
}
const QUIET = {
  mac: phrase('Quiet: no notifications, and not in the Dock'),
  windows: phrase('Quiet: no notifications, and not on the taskbar'),
  linux: phrase('Quiet: no notifications, and not in the launcher'),
}

type Props = {
  searches: SavedSearch[]
  /** Describes the scope of a saved search: All accounts, an account, or a folder of one. */
  whereOf: (search: SavedSearch) => string
  onSave: (searches: SavedSearch[]) => void
  /** Starts a new filter from a search. */
  onFilter: (search: SavedSearch) => void
  /** Where the inbox splits show; saved as soon as it is picked. */
  splitsShown: NonNullable<Settings['splitsShown']>
  onSplitsShown: (shown: NonNullable<Settings['splitsShown']>) => void
}

// A search without a name is named after its query; one without a query is dropped.
const cleaned = (list: SavedSearch[]) =>
  list.filter((s) => s.query.trim()).map((s) => ({ ...s, name: s.name.trim() || s.query.trim(), query: s.query.trim() }))

/**
 * Settings → Searches: edit, remove, turn into a filter, or add saved searches (name, query, scope). Searches saved
 * in an inbox can become splits of it (server/mail/splits.ts); splits are listed first, in the order they take mail,
 * reordered by dragging or ⌥↑/⌥↓ on the handle, and each can notify or stay quiet. Saved when the section unmounts.
 */
export function SearchSettings({ searches, whereOf, onSave, onFilter, splitsShown, onSplitsShown }: Props) {
  const [list, setList] = useState(searches)
  const [dragging, setDragging] = useState<string | null>(null)
  const hint = useKey()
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
  // Splits first, in order, then the other searches.
  const splits = list.filter((s) => s.split)
  const others = list.filter((s) => !s.split)
  const ordered = (all: SavedSearch[]) => [...all.filter((s) => s.split), ...all.filter((s) => !s.split)]
  /** Moves a search to the position of another one of the same kind (split or not). */
  const moveTo = (id: string, to: string) =>
    setList((all) => {
      const next = ordered(all)
      const fromIndex = next.findIndex((s) => s.id === id)
      const toIndex = next.findIndex((s) => s.id === to)
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex || next[fromIndex].split !== next[toIndex].split) return all
      next.splice(toIndex, 0, ...next.splice(fromIndex, 1))
      return next
    })
  const moveBy = (s: SavedSearch, by: number) => {
    const kind = s.split ? splits : others
    const to = kind[kind.indexOf(s) + by]
    if (to) moveTo(s.id, to.id)
  }

  const row = (s: SavedSearch) => (
    <div
      key={s.id}
      className={['saved-search-edit', s.split && 'split', dragging === s.id && 'dragged'].filter(Boolean).join(' ')}
      onDragOver={(e) => dragging && (e.preventDefault(), moveTo(dragging, s.id))}
      onDrop={(e) => e.preventDefault()}
    >
      <button
        className="icon grip"
        draggable
        title={shown(t('Drag, or ⌥↑ and ⌥↓, to change the order'))}
        aria-label={t('Move {name}', { name: s.name || s.query })}
        onDragStart={(e) => (e.dataTransfer.setData('text/plain', s.id), (e.dataTransfer.effectAllowed = 'move'), setDragging(s.id))}
        onDragEnd={() => setDragging(null)}
        onKeyDown={(e) => {
          if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
          e.preventDefault()
          moveBy(s, e.key === 'ArrowUp' ? -1 : 1)
        }}
      >
        <GripVertical size={14} />
      </button>
      <input className="name" aria-label={t('Name')} value={s.name} onChange={(e) => edit(s.id, { name: e.target.value })} placeholder={t('Name')} />
      <input className="query" aria-label={t('Search for')} value={s.query} onChange={(e) => edit(s.id, { query: e.target.value })} placeholder="from:anna has:attachment" spellCheck={false} />
      <div className="actions">
        {s.split && (
          <button
            className="icon"
            aria-pressed={Boolean(s.notify)}
            title={t(s.notify ? NOTIFIED[system] : QUIET[system])}
            aria-label={t('Notify of new mail in {name}', { name: s.name || s.query })}
            onClick={() => edit(s.id, { notify: !s.notify })}
          >
            {s.notify ? <Bell size={15} /> : <BellOff size={15} />}
          </button>
        )}
        <button className="icon" title={t('Make a filter from this search')} aria-label={t('Make a filter from {name}', { name: s.name || s.query })} disabled={!s.query.trim()} onClick={() => onFilter({ ...s, query: s.query.trim() })}>
          <Filter size={15} />
        </button>
        <button className="icon" title={t('Remove')} aria-label={t('Remove {name}', { name: s.name || s.query })} onClick={() => setList((all) => all.filter((o) => o.id !== s.id))}>
          <Trash2 size={15} />
        </button>
      </div>
      <div className="saved-where">
        <span className="muted small">{t('In {place}', { place: whereOf(s) })}</span>
        {splittable(viewOf(s)) && (
          <Switch
            label={t('Split the inbox: its mail leaves Inbox for a tab of its own')}
            checked={Boolean(s.split)}
            onChange={(split) => setList((all) => ordered(all.map((o) => (o.id === s.id ? { ...o, split } : o))))}
          />
        )}
      </div>
    </div>
  )

  return (
    <div className="searches">
      <h2>{t('Saved searches')}</h2>
      <p className="muted small">
        {tx('Save a search with {key} while searching. Saved searches show below the field as you type, and in {palette}.', {
          key: <kbd key="key">{hint('save-search') ?? '–'}</kbd>,
          palette: <kbd key="palette">{hint('palette') ?? '–'}</kbd>,
        })}
      </p>
      {splits.length > 0 && (
        <Group title={t('Splits of the inbox')} hint={t('Mail goes to the first split that finds it, top to bottom. What none finds stays in Inbox.')}>
          <Choice
            label={t('Show splits')}
            value={splitsShown}
            options={[
              ['tabs', t('Above the list')],
              ['sidebar', t('In the sidebar')],
            ]}
            onChange={onSplitsShown}
          />
          {splits.map(row)}
        </Group>
      )}
      <Group title={splits.length > 0 ? t('Other saved searches') : undefined}>
        {others.map(row)}
        {!list.length && <p className="settings-card-empty">{t('No saved searches yet.')}</p>}
        <button className="settings-card-add" onClick={() => setList((all) => [...all, savedOf(all, '', '', {})])}>
          <Plus size={15} /> {t('Add search')}
        </button>
      </Group>
    </div>
  )
}
