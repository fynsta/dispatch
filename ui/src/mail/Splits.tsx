import { Check, Inbox, Pencil, Plus, Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useCalled } from '../useCalled'
import { Dialog } from '../components/Dialog'
import { t, tn } from '../i18n'
import { shown, titled } from '../keys'
import { system } from '../platform'
import { Hint, Switch } from '../components/Controls'
import type { View } from '../app/view'
import { threadsOf, type Thread } from './threads'
import { useReorder } from '../order'
import type { SavedSearch } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

// Hints for whether a split's new mail counts in each system's unread indicator (named as in Settings → Notifications).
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
  /** The inbox to split and the initial search text. */
  inbox: View
  query: string
  onSplit: (split: { name: string; query: string; notify: boolean }) => void
  onClose: () => void
}

/** Dialog to split off a search: name and query, a preview of the inbox mail it would take, and whether its new mail notifies and counts in the Dock (off unless asked). */
export function SplitSheet({ inbox, query: start, onSplit, onClose }: SheetProps) {
  const [name, setName] = useState('')
  const [words, setWords] = useState(start)
  const [loud, setLoud] = useState(false)
  const [found, setFound] = useState<Thread[] | null>(null)
  const typed = words.trim()

  // Previews the matching inbox mail once typing pauses.
  useEffect(() => setFound(null), [typed, inbox.account])
  useCalled('GET /api/messages', typed ? [{ account: inbox.account, q: `${typed} in:inbox` }] : null, [typed, inbox.account], (page) => setFound(threadsOf(page.messages)), {
    delay: 300,
    failed: () => setFound([]),
  })

  const unread = found?.filter((thread) => thread.messages.some((m) => !m.seen)).length ?? 0
  return (
    <Dialog as="form" className="sheet split-sheet" label={t('Split off a search')} onClose={onClose} onSubmit={(e) => (e.preventDefault(), typed && onSplit({ name: name.trim(), query: typed, notify: loud }))}>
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
              <span className="finds-who">{thread.latest.from.name || thread.latest.from.address}</span>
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
    </Dialog>
  )
}

type TabsProps = {
  splits: SavedSearch[]
  /** The selected split's ID, or undefined for the inbox's own list. */
  current?: string
  /** Unread count of a split ('' is the inbox's own list); undefined until counted. */
  unread: (split: string) => number | undefined
  /** The shortcut of the nth tab, counting from 1 (the inbox's own list). */
  keyOf: (n: number) => string | undefined
  onPick: (split?: string) => void
  /** A split was dragged before or after another. */
  onMove: (from: string, to: string, after: boolean) => void
  onAdd: () => void
}

/**
 * Tabs above an inbox's list (see server/mail/splits.ts): Inbox (what no split finds), then each splitting saved search
 * in order with its unread count, dragged into another order, and + to add another.
 */
export function SplitTabs({ splits, current, unread, keyOf, onPick, onMove, onAdd }: TabsProps) {
  const reorder = useReorder((from, to, after) => onMove(from.key, to.key, after))
  const tab = (split: SavedSearch | undefined, n: number) => {
    const count = unread(split?.id ?? '')
    const name = split?.name ?? t('Inbox')
    return (
      <button
        key={split?.id ?? ''}
        {...(split && reorder.row({ group: 'splits', key: split.id }, undefined, true))}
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
    <nav className="splits" role="tablist" aria-label={t('Splits of the inbox')} {...reorder.nowhere}>
      {tab(undefined, 1)}
      {splits.map((s, i) => tab(s, i + 2))}
      <button className="add" title={t('Split off a search')} aria-label={t('Split off a search')} onClick={onAdd}>
        <Plus size={15} />
      </button>
    </nav>
  )
}

/** Banner above a split's list: its query, Done with all, and Edit (opens Settings → Searches). */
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
