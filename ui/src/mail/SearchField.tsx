import { BookmarkPlus, Clock, Columns2, CornerDownRight, Search, X } from 'lucide-react'
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { composingKey, titled } from '../keys'
import { useListKeys } from '../listKeys'
import { completions, recentOf, suggested, wantsPeople, type Completion } from './searches'
import type { Contact } from '../../../server/api/people.js'
import type { SavedSearch } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

type Props = {
  text: string
  onText: (text: string) => void
  /** True while AI is turning text after ? into a search; the field is read-only until it finishes. */
  asking: boolean
  placeholder: string
  searches: SavedSearch[]
  /** Recent searches, newest first. */
  recent: string[]
  /** The saved search currently shown in the list (excluded from the suggestions). */
  shown?: SavedSearch
  /** Whether there is a search to save. */
  savable: boolean
  saveKey?: string
  /** Runs the search for the field's text, or for a picked recent search. */
  onSubmit: (text?: string) => void
  onPick: (search: SavedSearch) => void
  onSave: () => void
  /** In an inbox: splits it by this search, moving its mail into a list of its own. */
  onSplit?: () => void
  onClose: () => void
}

/** A suggestion below the field: a completion of the term being typed, a saved search, or a recent one. */
type Item = { kind: 'complete'; completion: Completion } | { kind: 'saved'; search: SavedSearch } | { kind: 'recent'; query: string }
const HEADS = { complete: null, saved: phrase('Saved'), recent: phrase('Recent') }

/**
 * The toolbar's search field. While focused it suggests: completions of the term being typed (an operator, or a person
 * after from:, to:, cc: or with:), then saved and recent searches containing the typed text (all of them while nothing
 * is typed). ↓/↑ move through them; ↵ or a click completes the term or runs the search; ↵ with none picked searches
 * the typed text. Tab completes with the picked or first completion. The bookmark saves the search, like ⌘S.
 */
export function SearchField({ text, onText, asking, placeholder, searches, recent, shown, savable, saveKey, onSubmit, onPick, onSave, onSplit, onClose }: Props) {
  const id = useId()
  const [focused, setFocused] = useState(true)
  const [at, setAt] = useState(-1)
  // Contacts for completing names, fetched once a term needs them while the field is open.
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
  const move = useListKeys({ count: items.length, index: at, onIndex: setAt, wrap: true, field: true })
  const type = (value: string) => (setAt(-1), onText(value))
  /** A completion is put into the field (which keeps focus for further typing); a search is run. */
  function choose(item: Item) {
    setAt(-1)
    // Setting the whole value leaves the caret at its end.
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
          // Tab completes the typed term with the picked or first completion; with none it keeps its default behaviour.
          if (e.key === 'Tab' && !e.shiftKey) {
            const completion = picked?.kind === 'complete' ? picked : items.find((i) => i.kind === 'complete')
            if (completion) (e.preventDefault(), choose(completion))
            return
          }
          if (move(e)) e.preventDefault()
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
                  // Prevents the click from taking focus out of the field.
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
