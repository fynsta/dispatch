import { Check, Inbox, Pencil, Plus, Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call, type SavedSearch } from '../api'
import { phrase, t, tn } from '../i18n'
import { shown, titled } from '../keys'
import { system } from '../platform'
import { Hint, Switch } from '../settings/Settings'
import type { View } from './Sidebar'
import { threadsOf, type Thread } from './threads'

// Whether a split's new mail counts where each system shows Dispatch's unread mail (as Settings → Notifications names it).
const COUNTED = {
  mac: phrase('As in the inbox, and it counts in the Dock’s badge.'),
  windows: phrase('As in the inbox, and it shows on the taskbar.'),
  linux: phrase('As in the inbox, and it counts in the launcher.'),
}
const UNCOUNTED = {
  mac: phrase('Off, and it doesn’t count in the Dock’s badge either.'),
  windows: phrase('Off, and it doesn’t show on the taskbar either.'),
  linux: phrase('Off, and it doesn’t count in the launcher either.'),
}

type SheetProps = {
  /** The inbox to split, and what is searched for to begin with. */
  inbox: View
  query: string
  onSplit: (split: { name: string; query: string; notify: boolean }) => void
  onClose: () => void
}

/**
 * Split off a search: its name and words, and what of the inbox it would take before it does, the newest few of it;
 * whether its mail tells of itself as it comes and counts in the Dock, as the inbox's does, which it doesn't unless asked.
 */
export function SplitSheet({ inbox, query: start, onSplit, onClose }: SheetProps) {
  const [name, setName] = useState('')
  const [words, setWords] = useState(start)
  const [loud, setLoud] = useState(false)
  const [found, setFound] = useState<Thread[] | null>(null)
  const typed = words.trim()

  // What it would take, asked for once typing pauses.
  useEffect(() => {
    setFound(null)
    if (!typed) return
    let current = true
    const timer = setTimeout(() => {
      call('GET /api/messages', { account: inbox.account, q: `${typed} in:inbox` })
        .then((page) => current && setFound(threadsOf(page.messages)))
        .catch(() => current && setFound([]))
    }, 300)
    return () => ((current = false), clearTimeout(timer))
  }, [typed, inbox.account])

  const unread = found?.filter((thread) => thread.messages.some((m) => !m.seen)).length ?? 0
  return (
    <div className="scrim" onMouseDown={onClose}>
      <form className="sheet split-sheet" onMouseDown={(e) => e.stopPropagation()} onSubmit={(e) => (e.preventDefault(), typed && onSplit({ name: name.trim(), query: typed, notify: loud }))}>
        <button type="button" className="icon close" onClick={onClose} title={titled(t('Close'), 'Esc')} aria-label={t('Close')}>
          <X size={16} />
        </button>
        <h2>{t('Split off a search')}</h2>
        <p className="muted">{t('Mail this search finds moves from Inbox to its own tab. The search stays in {palette} and Settings → Searches.', { palette: shown('⌘K') })}</p>
        <label className="stacked">
          <span>{t('Name')}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={typed || t('Newsletters')} autoFocus={Boolean(start)} />
        </label>
        <label className="stacked">
          <span>{t('Search for')}</span>
          <input className="query" value={words} onChange={(e) => setWords(e.target.value)} placeholder="is:bulk" spellCheck={false} autoFocus={!start} />
        </label>
        {typed && (
          <div className="finds" aria-live="polite">
            <div className="finds-head">
              <Inbox size={14} />
              <span>
                {found === null
                  ? t('Looking in the inbox…')
                  : found.length
                    ? tn(found.length, '{n} conversation in the inbox now, {unread} unread', '{n} conversations in the inbox now, {unread} unread', { unread })
                    : t('Nothing in the inbox now')}
              </span>
            </div>
            {found?.slice(0, 3).map((thread) => (
              <div key={thread.id} className="finds-row">
                <span className="who">{thread.latest.from.name || thread.latest.from.address}</span>
                <span>{thread.subject || t('(no subject)')}</span>
              </div>
            ))}
          </div>
        )}
        <Switch label={t('Notify me of new mail here')} checked={loud} onChange={setLoud} />
        <Hint>{t(loud ? COUNTED[system] : UNCOUNTED[system])}</Hint>
        <div className="sheet-buttons">
          <button type="button" className="ghost" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="primary" disabled={!typed}>
            {t('Split off')} <kbd>↵</kbd>
          </button>
        </div>
      </form>
    </div>
  )
}

type TabsProps = {
  splits: SavedSearch[]
  /** The split shown, or undefined for the inbox's own list. */
  current?: string
  /** What is unread in a split, '' the inbox's own list; undefined while not counted. */
  unread: (split: string) => number | undefined
  /** The keys of the nth tab, from the first, the inbox's own. */
  keyOf: (n: number) => string | undefined
  onPick: (split?: string) => void
  onAdd: () => void
}

/**
 * The splits of an inbox above its list (server/mail/splits.js): Inbox, what none of them finds, then each saved search that
 * splits it, in order, with what is unread in it; and + to split off another search.
 */
export function SplitTabs({ splits, current, unread, keyOf, onPick, onAdd }: TabsProps) {
  const tab = (split: SavedSearch | undefined, n: number) => {
    const count = unread(split?.id ?? '')
    const name = split?.name ?? t('Inbox')
    return (
      <button
        key={split?.id ?? ''}
        role="tab"
        aria-selected={current === split?.id}
        title={titled(split ? `${name} · ${split.query}` : t('Inbox: what no split finds'), keyOf(n))}
        onClick={() => onPick(split?.id)}
      >
        {name}
        {count ? <span className="count">{count}</span> : null}
      </button>
    )
  }
  return (
    <nav className="splits" role="tablist" aria-label={t('Splits of the inbox')}>
      {tab(undefined, 1)}
      {splits.map((s, i) => tab(s, i + 2))}
      <button className="add" title={t('Split off a search')} aria-label={t('Split off a search')} onClick={onAdd}>
        <Plus size={15} />
      </button>
    </nav>
  )
}

/** Over a split's list: what it searches for, Done with all that it has, and Edit, in Settings → Searches. */
export function SplitBanner({ split, onDone, onEdit }: { split: SavedSearch; onDone: () => void; onEdit: () => void }) {
  return (
    <div className="list-banner split-banner">
      <Search size={13} />
      <code>{split.query}</code>
      <button className="link" onClick={onDone}>
        <Check size={13} /> {t('Done with all')}
      </button>
      <button className="link" onClick={onEdit}>
        <Pencil size={12} /> {t('Edit')}
      </button>
    </div>
  )
}
