import { BookmarkPlus, Clock, Columns2, CornerDownRight, Search, X } from 'lucide-react'
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { call, type Contact, type SavedSearch } from '../api'
import { phrase, t } from '../i18n'
import { composingKey, titled } from '../keys'
import { completions, recentOf, suggested, wantsPeople, type Completion } from './searches'

type Props = {
  text: string
  onText: (text: string) => void
  /** While AI turns words after ? into a search, the field waits. */
  asking: boolean
  placeholder: string
  searches: SavedSearch[]
  /** The searches typed lately, newest first. */
  recent: string[]
  /** The saved search the list shows, left out of the suggestions; and whether there is a search to save. */
  shown?: SavedSearch
  savable: boolean
  saveKey?: string
  /** Searches for what the field says, or for a recent search picked. */
  onSubmit: (text?: string) => void
  onPick: (search: SavedSearch) => void
  onSave: () => void
  /** In an inbox, splits it by the search: its mail leaves the inbox for a list of its own. */
  onSplit?: () => void
  onClose: () => void
}

/** What shows below the field: the term being typed completed, a saved search, or a recent one. */
type Item = { kind: 'complete'; completion: Completion } | { kind: 'saved'; search: SavedSearch } | { kind: 'recent'; query: string }
const HEADS = { complete: null, saved: phrase('Saved'), recent: phrase('Recent') }

/**
 * The search field in the toolbar. Below it, while it has focus: the term being typed completed, an operator or after
 * from:, to:, cc: or with: a person; then the saved searches whose name or words have what is typed, and the searches
 * typed lately that have it, all of them while nothing is. ↓ and ↑ go through them; ↵ or a click completes the term or
 * searches, and ↵ with none picked searches for what is typed. Tab completes with the one picked, or the first.
 * The bookmark saves the search, as ⌘S does.
 */
export function SearchField({ text, onText, asking, placeholder, searches, recent, shown, savable, saveKey, onSubmit, onPick, onSave, onSplit, onClose }: Props) {
  const id = useId()
  const [focused, setFocused] = useState(true)
  const [at, setAt] = useState(-1)
  // The people to complete names with, fetched once a term wants them, while the field is open.
  const [people, setPeople] = useState<Contact[] | null>(null)
  const asked = useRef(false)
  const wanted = wantsPeople(text)
  useEffect(() => {
    if (!wanted || asked.current) return
    asked.current = true
    call('GET /api/contacts').then(setPeople, () => setPeople([]))
  }, [wanted])

  const items: Item[] =
    focused && !asking
      ? [
          ...completions(text, people).map((completion): Item => ({ kind: 'complete', completion })),
          ...suggested(searches, text, shown?.id).map((search): Item => ({ kind: 'saved', search })),
          ...recentOf(recent, text, searches).map((query): Item => ({ kind: 'recent', query })),
        ]
      : []
  const picked = items[at]
  const type = (value: string) => (setAt(-1), onText(value))
  /** A completion goes into the field, which keeps the focus to type on; a search searches. */
  function choose(item: Item) {
    setAt(-1)
    // Set as a whole, the value leaves the caret at its end, to type on.
    if (item.kind === 'complete') return onText(item.completion.text)
    if (item.kind === 'saved') return onPick(item.search)
    onText(item.query)
    onSubmit(item.query)
  }
  const keyOf = (item: Item) => (item.kind === 'complete' ? `c:${item.completion.text}` : item.kind === 'saved' ? `s:${item.search.id}` : `r:${item.query}`)

  return (
    <form
      className="search-field"
      onSubmit={(e) => {
        e.preventDefault()
        if (picked) return choose(picked)
        onSubmit()
      }}
    >
      <Search size={17} />
      <input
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
          // Tab completes the term typed, with the completion picked or the first; elsewhere it goes on as it would.
          if (e.key === 'Tab' && !e.shiftKey) {
            const completion = picked?.kind === 'complete' ? picked : items.find((i) => i.kind === 'complete')
            if (completion) (e.preventDefault(), choose(completion))
            return
          }
          if (!items.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
          e.preventDefault()
          const by = e.key === 'ArrowDown' ? 1 : -1
          setAt((i) => (i + by < -1 ? items.length - 1 : i + by >= items.length ? -1 : i + by))
        }}
        placeholder={placeholder}
      />
      {savable && (
        <button type="button" className="icon small" onClick={onSave} title={titled(t('Save this search'), saveKey)} aria-label={t('Save this search')}>
          <BookmarkPlus size={14} />
        </button>
      )}
      {onSplit && (
        <button type="button" className="icon small" onClick={onSplit} title={t('Split the inbox by this search')} aria-label={t('Split the inbox by this search')}>
          <Columns2 size={14} />
        </button>
      )}
      <button type="button" className="icon small" onClick={onClose} title={titled(t('Close'), 'Esc')} aria-label={t('Close')}>
        <X size={14} />
      </button>
      {items.length > 0 && (
        <div className="search-saved" role="listbox" id={`${id}-list`} aria-label={t('Suggestions')}>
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
                  className={[item.kind, i === at && 'on'].filter(Boolean).join(' ')}
                  // Keeps the focus in the field, which a click would take.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setAt(i)}
                  onClick={() => choose(item)}
                >
                  {item.kind === 'complete' ? (
                    <>
                      <CornerDownRight size={13} />
                      <span className="term">{item.completion.label}</span>
                      {(item.completion.name || item.completion.hint) && <span className="hint">{item.completion.name ?? t(item.completion.hint!)}</span>}
                    </>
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
                </div>
              </Fragment>
            )
          })}
        </div>
      )}
    </form>
  )
}
