import type * as React from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Draft } from '../api'
import { composingKey } from '../keys'
import type { RichText } from './Editor'
import { matchesIn, nearest, replaceOne } from './find'
import { textOf } from './rich'

/** Find and replace in the text: ⌘F finds, ⌥⌘F replaces too. What was looked for stays for the next time it opens. */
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
  // Where the caret was as the bar opened: what is typed finds from there.
  const findFrom = useRef(0)
  const focusing = useRef<'find' | 'replace' | null>(null)
  // Find looks in the text as it shows, not in the Markdown it is kept as.
  const shownText = useMemo(() => (findBar ? textOf(draft.text) : ''), [findBar, draft.text])
  const matches = useMemo(() => (findBar ? matchesIn(shownText, finding.query, finding.matchCase) : []), [findBar, shownText, finding.query, finding.matchCase])
  const match = matches.length ? Math.min(current, matches.length - 1) : -1
  const found = useMemo(() => (findBar ? { ranges: matches, current: match } : null), [findBar, matches, match])

  /** Opens the bar, or goes to it, with what is selected in the text, if on one line, to look for. */
  function openFind(bar: 'find' | 'replace') {
    const area = body.current
    const text = area?.text ?? ''
    const [selectionStart, selectionEnd] = area?.textSelection ?? [0, 0]
    const selected = text.slice(selectionStart, selectionEnd)
    const query = selected && !selected.includes('\n') && document.activeElement === area ? selected : finding.query
    if (!findBar) findFrom.current = selectionStart
    setFinding((f) => ({ ...f, query }))
    // Open already, it stays on the match it shows.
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

  /** ⌘G and ↵ go to the next match, ⇧⌘G and ⇧↵ to the one before, round again at the ends. */
  function go(step: 1 | -1) {
    if (!matches.length) return
    setCurrent((match + step + matches.length) % matches.length)
  }

  // The match gone to is selected in the text, while the bar has the keys; the editor scrolls to it.
  useEffect(() => {
    const area = body.current
    if (!area || match < 0 || document.activeElement === area) return
    area.selectText(...matches[match])
  }, [matches, match])

  /** Puts the replacement in place of the match shown, as typing would, and goes on to the next. */
  function replace() {
    if (match < 0 || running) return
    const edit = replaceOne(matches, match, finding.replacement)
    const text = shownText.slice(0, edit.from) + edit.insert + shownText.slice(edit.to)
    body.current?.replaceText([edit])
    setCurrent(nearest(matchesIn(text, finding.query, finding.matchCase), edit.select[0]))
    replaceField.current?.focus()
  }

  /** ⌥↵: every match at once, each keeping how it is formatted, which one ⌘Z takes back. */
  function replaceEvery() {
    if (running || !matches.length) return
    body.current?.replaceText(matches.map(([from, to]) => ({ from, to, insert: finding.replacement })))
    setReplaced(matches.length)
    replaceField.current?.focus()
  }

  /** Esc: back to writing, with the match shown selected. */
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
    // ⌘↵, ⌘G and the composer's other keys still work from here.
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
