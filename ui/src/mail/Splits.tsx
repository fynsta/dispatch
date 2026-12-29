import { Check, Inbox, Pencil, Plus, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useCalled } from '../useCalled'
import { CloseButton, Dialog } from '../components/Dialog'
import { t, tn } from '../i18n'
import { keyOrDash, titled, useKey } from '../keys'
import { system } from '../platform'
import { Hint, Switch } from '../components/Controls'
import { TextBox } from '../components/TextBox'
import type { View } from './view'
import { subjectOf, threadsOf, type Thread } from './threads'
import { useReorder } from '../order'
import type { SavedSearch } from '../../../server/api/settings.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { displayName } from '../../../server/text/addresses.ts'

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

export const splitBell = (notify: boolean) => t(notify ? NOTIFIED[system] : QUIET[system])

type SheetProps = {
  inbox: View
  query: string
  onSplit: (split: { name: string; query: string; notify: boolean }) => void
  onClose: () => void
}

export function SplitSheet({ inbox, query: start, onSplit, onClose }: SheetProps) {
  const key = useKey()
  const [name, setName] = useState('')
  const [words, setWords] = useState(start)
  const [loud, setLoud] = useState(false)
  const [found, setFound] = useState<Thread[] | null>(null)
  const typed = words.trim()

  useEffect(() => void setFound(null), [typed, inbox.account])
  useCalled('GET /api/messages', typed ? [{ account: inbox.account, q: `${typed} in:inbox` }] : null, [typed, inbox.account], (page) => setFound(threadsOf(page.messages)), {
    delay: 300,
    failed: () => setFound([]),
  })

  const unread = found?.filter((thread) => !thread.seen).length ?? 0
  return (
    <Dialog as="form" className="sheet split-sheet" label={t('Split off a search')} onClose={onClose} onSubmit={(e) => (e.preventDefault(), typed && onSplit({ name: name.trim(), query: typed, notify: loud }))}>
      <CloseButton onClick={onClose} />
      <h2>{t('Split off a search')}</h2>
      <p className="muted">{t('Mail this search finds moves from Inbox to its own tab. The search stays in {palette} and Settings → Searches.', { palette: keyOrDash(key('palette')) })}</p>
      <label className="stacked">
        <span>{t('Name')}</span>
        <TextBox value={name} onChange={(e) => setName(e.target.value)} placeholder={typed || t('Newsletters')} autoFocus={Boolean(start)} />
      </label>
      <label className="stacked">
        <span>{t('Search for')}</span>
        <TextBox className="query-box" value={words} onChange={(e) => setWords(e.target.value)} placeholder="is:bulk" spellCheck={false} autoFocus={!start} />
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
              <span className="finds-who">{displayName(thread.latest.from)}</span>
              <span>{subjectOf(thread.subject)}</span>
            </div>
          ))}
        </div>
      )}
      <Switch label={t('Notify me of new mail here')} checked={loud} onChange={setLoud} />
      <Hint>{splitBell(loud)}</Hint>
      <div className="sheet-buttons">
        <button type="button" className="ghost" onClick={onClose}>
          {t('Cancel')} <kbd>Esc</kbd>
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
  current?: string
  unread: (split: string) => number | undefined
  keyOf: (n: number) => string | undefined
  onPick: (split?: string) => void
  onMove: (from: string, to: string, after: boolean) => void
  onAdd: () => void
}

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
      <button className="add" title={t('Split off a search…')} aria-label={t('Split off a search…')} onClick={onAdd}>
        <Plus size={15} />
      </button>
    </nav>
  )
}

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
