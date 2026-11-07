import type * as React from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { composingKey } from '../keys'
import type { RichText } from './Editor'
import { matchesIn, nearest, replaceOne } from './find'
import { textOf } from './rich'
import type { Draft } from '../../../server/api/compose.js'

/** Find and replace in the text: ⌘F finds, ⌥⌘F also replaces. The query is kept when the bar is reopened. */
export function useFind(scope: UseFindScope) {
  const {
    draft, body, running
  } = scope
  const [findBar, setFindBar] = useState<'find' | 'replace' | null>(null)
  const [finding, setFinding] = useState({ query: '', replacement: '', matchCase: false })
  const [current, setCurrent] = useState(0)
  const [replaced, setReplaced] = useState<number | null>(null)
  const findField = useRef<HTMLInputElement>(null)
  const replaceField = useRef<HTMLInputElement>(null)
  // Caret offset when the bar opened; matching starts from there.
  const findFrom = useRef(0)
  const focusing = useRef<'find' | 'replace' | null>(null)
  // Searches the displayed text, not the stored Markdown.
  const shownText = useMemo(() => (findBar ? textOf(draft.text) : ''), [findBar, draft.text])
  const matches = useMemo(() => (findBar ? matchesIn(shownText, finding.query, finding.matchCase) : []), [findBar, shownText, finding.query, finding.matchCase])
  const match = matches.length ? Math.min(current, matches.length - 1) : -1
  const found = useMemo(() => (findBar ? { ranges: matches, current: match } : null), [findBar, matches, match])

  /** Opens or focuses the bar, using the selection as the query if it is on a single line. */
  function openFind(bar: 'find' | 'replace') {
    const area = body.current
    const text = area?.text ?? ''
    const [selectionStart, selectionEnd] = area?.textSelection ?? [0, 0]
    const selected = text.slice(selectionStart, selectionEnd)
    const query = selected && !selected.includes('\n') && document.activeElement === area ? selected : finding.query
    if (!findBar) findFrom.current = selectionStart
    setFinding((f) => ({ ...f, query }))
    // If the bar is already open with the same query, stay on the current match.
    if (!findBar || query !== finding.query) setCurrent(nearest(matchesIn(text, query, finding.matchCase), findFrom.current))
    setReplaced(null)
    setFindBar((open) => (open === 'replace' ? open : bar))
    focusing.current = bar
  }

  useLayoutEffect(() => {
    const field = focusing.current === 'replace' ? replaceField.current : focusing.current === 'find' ? findField.current : null
    if (!field) return
    focusing.current = null
    field.focus()
    field.select()
  })

  function look(change: Partial<typeof finding>) {
    const next = { ...finding, ...change }
    setFinding(next)
    setReplaced(null)
    if ('query' in change || 'matchCase' in change) setCurrent(nearest(matchesIn(shownText, next.query, next.matchCase), findFrom.current))
  }

  /** ⌘G and ↵ go to the next match, ⇧⌘G and ⇧↵ to the previous one, wrapping at the ends. */
  function go(step: 1 | -1) {
    if (!matches.length) return
    setCurrent((match + step + matches.length) % matches.length)
  }

  // Selects the current match in the editor (which scrolls to it) while the bar keeps keyboard focus.
  useEffect(() => {
    const area = body.current
    if (!area || match < 0 || document.activeElement === area) return
    area.selectText(...matches[match])
  }, [matches, match])

  /** Replaces the current match and moves to the next. */
  function replace() {
    if (match < 0 || running) return
    const edit = replaceOne(matches, match, finding.replacement)
    const text = shownText.slice(0, edit.from) + edit.insert + shownText.slice(edit.to)
    body.current?.replaceText([edit])
    setCurrent(nearest(matchesIn(text, finding.query, finding.matchCase), edit.select[0]))
    replaceField.current?.focus()
  }

  /** ⌥↵: replaces every match, keeping each one's formatting; a single ⌘Z undoes all. */
  function replaceEvery() {
    if (running || !matches.length) return
    body.current?.replaceText(matches.map(([from, to]) => ({ from, to, insert: finding.replacement })))
    setReplaced(matches.length)
    replaceField.current?.focus()
  }

  /** Esc: returns to the text with the current match selected. */
  function closeFind() {
    const at = matches[match]
    setFindBar(null)
    setReplaced(null)
    body.current?.focus()
    if (at) body.current?.selectText(...at)
  }

  function onFindKey(e: KeyboardEvent<HTMLInputElement>) {
    if (composingKey(e)) return
    const command = e.metaKey || e.ctrlKey
    if (e.key === 'Enter' && !command && e.currentTarget === replaceField.current) (e.altKey ? replaceEvery : replace)()
    else if (e.key === 'Enter' && !command) go(e.shiftKey ? -1 : 1)
    else if (e.key === 'Escape') closeFind()
    // Other keys (⌘↵, ⌘G, ...) fall through to the composer.
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return { findBar, finding, replaced, findField, replaceField, matches, match, found, openFind, look, go, replace, replaceEvery, closeFind, onFindKey }
}

export type UseFindScope = {
  draft: Draft
  body: React.RefObject<RichText | null>
  running: boolean
}
