import { Bell, BellOff, Filter, GripVertical, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { SavedSearch, Settings } from '../api'
import { phrase, t, tx } from '../i18n'
import { shown, useKey } from '../keys'
import { system } from '../platform'
import { savedOf, splittable, viewOf } from '../mail/searches'
import { Choice, Switch } from '../components/Controls'

// What a split's bell says it does, where each system shows Dispatch's unread mail (as Settings → Notifications names it).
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
  /** Where a saved search searches, in words: All accounts, an account, or a folder of one. */
  whereOf: (search: SavedSearch) => string
  onSave: (searches: SavedSearch[]) => void
  /** A new filter for what a search finds. */
  onFilter: (search: SavedSearch) => void
  /** Where the splits of the inbox show, saved as it is picked. */
  splitsShown: NonNullable<Settings['splitsShown']>
  onSplitsShown: (shown: NonNullable<Settings['splitsShown']>) => void
}

// One with no name takes its words for one; one with no words goes.
const cleaned = (list: SavedSearch[]) =>
  list.filter((s) => s.query.trim()).map((s) => ({ ...s, name: s.name.trim() || s.query.trim(), query: s.query.trim() }))

/**
 * Settings → Searches: the saved searches, each with its name, its words and where it searches, to change, make a filter
 * from or remove, and a new one to add. Those saved in an inbox may split it (server/mail/splits.js): the splits come first,
 * in the order they take mail, dragged or moved with ⌥↑ and ⌥↓ by their handle into another, each telling of new mail
 * or not. Saved as the section closes, however it closes, as Writing's snippets are.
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
  // The splits first, in their order, then the rest, as they show.
  const splits = list.filter((s) => s.split)
  const others = list.filter((s) => !s.split)
  const ordered = (all: SavedSearch[]) => [...all.filter((s) => s.split), ...all.filter((s) => !s.split)]
  /** Moves a search to where another is, among those of its kind. */
  const moveTo = (id: string, to: string) =>
    setList((all) => {
      const next = ordered(all)
      const from = next.findIndex((s) => s.id === id)
      const at = next.findIndex((s) => s.id === to)
      if (from < 0 || at < 0 || from === at || next[from].split !== next[at].split) return all
      next.splice(at, 0, ...next.splice(from, 1))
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
        <>
          <h3>{t('Splits of the inbox')}</h3>
          <p className="muted small">{t('Mail goes to the first split that finds it, top to bottom. What none finds stays in Inbox.')}</p>
          <Choice
            label={t('Show splits')}
            value={splitsShown}
            options={[
              ['tabs', t('Above the list')],
              ['sidebar', t('In the sidebar')],
            ]}
            onChange={onSplitsShown}
          />
          <div className="settings-card">{splits.map(row)}</div>
          <h3>{t('Other saved searches')}</h3>
        </>
      )}
      <div className="settings-card">
        {others.map(row)}
        {!list.length && <p className="settings-card-empty">{t('No saved searches yet.')}</p>}
        <button className="settings-card-add" onClick={() => setList((all) => [...all, savedOf(all, '', '', {})])}>
          <Plus size={15} /> {t('Add search')}
        </button>
      </div>
    </div>
  )
}
