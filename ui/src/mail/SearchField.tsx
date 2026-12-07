import { BookmarkPlus, ChevronDown, Clock, Columns2, CornerDownRight, Search, X } from 'lucide-react'
import { classes } from '../classes'
import { Fragment, useEffect, useId, useState } from 'react'
import { blurFocused } from '../focusBack'
import { loadContacts } from '../people/suggestions'
import { t } from '../i18n'
import { composingKey } from '../keys'
import { Action } from '../components/Action'
import { RemoveMark } from '../components/RemoveMark'
import { below, useContextMenu } from '../components/ContextMenu'
import { SCOPE_LABELS, SCOPES, scopeAfter } from '../search/results'
import { EntryLine, type EntryContext } from '../list/EntryRow'
import type { Entry } from '../list/entries'
import { useListKeys } from '../listKeys'
import { fadesOut } from '../fadesOut'
import { recentOf, suggested } from './searches'
import { completions, wantsPeople, type Completion } from '../search/completions'
import type { Contact } from '../../../server/api/people.js'
import type { SavedSearch, SearchScope } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

type Props = {
  text: string
  onText: (text: string) => void
  asking: boolean
  placeholder: string
  searches: SavedSearch[]
  recent: string[]
  shown?: SavedSearch
  savable: boolean
  saveKey?: string
  onSubmit: (text?: string) => void
  onPick: (search: SavedSearch) => void
  onSave: () => void
  onSplit?: () => void
  onForget: (query: string) => void
  onRemove: (search: SavedSearch) => void
  onClose: () => void
  scope?: { scope: SearchScope; onScope: (scope: SearchScope) => void }
  found?: FoundWhileTyping
}

export type FoundWhileTyping = { entries: Entry[]; context: EntryContext; onOpen: (entry: Entry) => void }

type Saved = { kind: 'saved'; search: SavedSearch }
type Recent = { kind: 'recent'; query: string }
type Item = { kind: 'complete'; completion: Completion } | { kind: 'found'; entry: Entry } | Saved | Recent
const removable = (item: Item): item is Saved | Recent => item.kind === 'saved' || item.kind === 'recent'
const HEADS = { complete: null, found: phrase('Results'), saved: phrase('Saved'), recent: phrase('Recent') }

export function SearchField({ text, onText, asking, placeholder, searches, recent, shown, savable, saveKey, onSubmit, onPick, onSave, onSplit, onForget, onRemove, onClose, scope, found }: Props) {
  const id = useId()
  const scopeMenu = useContextMenu()
  const [focused, setFocused] = useState(true)
  const [at, setAt] = useState(-1)
  const [people, setPeople] = useState<Contact[] | null>(null)
  const wanted = wantsPeople(text)
  useEffect(() => void (wanted && loadContacts().then(setPeople)), [wanted])

  const items: Item[] =
    focused && !asking
      ? [
          ...completions(text, people).map((completion): Item => ({ kind: 'complete', completion })),
          ...(found?.entries ?? []).map((entry): Item => ({ kind: 'found', entry })),
          ...suggested(searches, text, shown?.id).map((search): Item => ({ kind: 'saved', search })),
          ...recentOf(recent, text, searches).map((query): Item => ({ kind: 'recent', query })),
        ]
      : []
  const picked = items[at]
  const move = useListKeys({ count: items.length, index: at, onIndex: setAt, wrap: true, field: true })
  const type = (value: string) => (setAt(-1), onText(value))
  function choose(item: Item) {
    setAt(-1)
    if (item.kind === 'complete') return onText(item.completion.text)
    if (item.kind === 'found') return (found?.onOpen(item.entry), blurFocused())
    if (item.kind === 'saved') return onPick(item.search)
    onText(item.query)
    onSubmit(item.query)
  }
  const remove = (item: Saved | Recent) => (item.kind === 'saved' ? onRemove(item.search) : onForget(item.query))
  const keyOf = (item: Item) => (item.kind === 'complete' ? `c:${item.completion.text}` : item.kind === 'found' ? `f:${item.entry.id}` : item.kind === 'saved' ? `s:${item.search.id}` : `r:${item.query}`)

  return (
    <form
      className="text-frame search-field"
      onSubmit={(e) => {
        e.preventDefault()
        if (picked) return choose(picked)
        onSubmit()
      }}
    >
      <Search size={17} />
      {scope && (
        <button
          type="button"
          className="search-scope"
          aria-haspopup="menu"
          aria-label={t('Search in {scope}', { scope: t(SCOPE_LABELS[scope.scope]) })}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            const { x, y } = below(e.currentTarget)
            scopeMenu.openAt(x, y, SCOPES.map((s) => ({ id: `scope-${s}`, label: t(SCOPE_LABELS[s]), group: '', checked: s === scope.scope, run: () => scope.onScope(s) })))
          }}
        >
          {t(SCOPE_LABELS[scope.scope])}
          <ChevronDown size={12} aria-hidden />
        </button>
      )}
      {scopeMenu.menu}
      <input
        className="text-frame-input"
        autoFocus
        role="combobox"
        aria-label={t('Search')}
        aria-expanded={items.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={picked ? `${id}-${at}` : undefined}
        aria-autocomplete="list"
        value={text}
        readOnly={asking}
        aria-busy={asking || undefined}
        onChange={(e) => type(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => (setFocused(false), setAt(-1))}
        onKeyDown={(e) => {
          if (composingKey(e)) return
          if (e.key === 'Escape') return picked ? setAt(-1) : onClose()
          if (e.key === 'Tab' && scope && !text) return (e.preventDefault(), scope.onScope(scopeAfter(scope.scope, e.shiftKey ? -1 : 1)))
          if (e.key === 'Tab' && !e.shiftKey) {
            const completion = picked?.kind === 'complete' ? picked : items.find((i) => i.kind === 'complete')
            if (completion) (e.preventDefault(), choose(completion))
            return
          }
          if (picked && removable(picked) && e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete')) {
            e.preventDefault()
            setAt(Math.min(at, items.length - 2))
            return remove(picked)
          }
          if (move(e)) e.preventDefault()
        }}
        placeholder={placeholder}
      />
      {savable && <Action className="small" icon={<BookmarkPlus size={14} />} label={t('Save this search')} keys={saveKey} onClick={onSave} />}
      {onSplit && <Action className="small" icon={<Columns2 size={14} />} label={t('Split the inbox by this search')} onClick={onSplit} />}
      <Action className="small" icon={<X size={14} />} label={t('Close')} keys="Esc" onClick={onClose} />
      {items.length > 0 && (
        <div ref={fadesOut} className="search-saved popover" role="listbox" id={`${id}-list`} aria-label={t('Suggestions')}>
          {items.map((item, i) => {
            const head = HEADS[item.kind]
            return (
              <Fragment key={keyOf(item)}>
                {head && items[i - 1]?.kind !== item.kind && (
                  <div className="search-head" role="presentation">
                    {t(head)}
                  </div>
                )}
                <div
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === at}
                  className={classes(item.kind, i === at && 'on')}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => i !== at && setAt(i)}
                  onClick={() => choose(item)}
                >
                  {item.kind === 'complete' ? (
                    <>
                      <CornerDownRight size={13} />
                      <span className="term">{item.completion.label}</span>
                      {(item.completion.name || item.completion.hint) && <span className="hint">{item.completion.name ?? t(item.completion.hint!)}</span>}
                    </>
                  ) : item.kind === 'found' ? (
                    <EntryLine entry={item.entry} context={found!.context} />
                  ) : item.kind === 'saved' ? (
                    <>
                      <Search size={13} />
                      <span className="name">{item.search.name}</span>
                      <span className="query">{item.search.query}</span>
                    </>
                  ) : (
                    <>
                      <Clock size={13} />
                      <span className="query recent">{item.query}</span>
                    </>
                  )}
                  {removable(item) && <RemoveMark label={item.kind === 'saved' ? t('Remove') : t('Remove from recent')} onRemove={() => remove(item)} />}
                </div>
              </Fragment>
            )
          })}
        </div>
      )}
    </form>
  )
}
