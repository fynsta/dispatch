import type * as React from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { stepped } from '../listKeys'
import type { Edit, RichText } from './editor/richText'
import { matchesIn, nearest, type Match } from '../find'
import { textOf } from './editor/serialize'
import type { Draft } from '../../../server/api/compose.ts'

type Scope = {
  draft: Draft
  body: React.RefObject<RichText | null>
  running: boolean
}

export function useFind({ draft, body, running }: Scope) {
  const [findBar, setFindBar] = useState<'find' | 'replace' | null>(null)
  const [finding, setFinding] = useState({ query: '', replacement: '', matchCase: false })
  const [current, setCurrent] = useState(0)
  const [replaced, setReplaced] = useState<number | null>(null)
  const findField = useRef<HTMLInputElement>(null)
  const replaceField = useRef<HTMLInputElement>(null)
  const findFrom = useRef(0)
  const focusing = useRef<'find' | 'replace' | null>(null)
  const shownText = useMemo(() => (findBar ? textOf(draft.text) : ''), [findBar, draft.text])
  const matches = useMemo(() => (findBar ? matchesIn(shownText, finding.query, finding.matchCase) : []), [findBar, shownText, finding.query, finding.matchCase])
  const match = matches.length ? Math.min(current, matches.length - 1) : -1
  const found = useMemo(() => (findBar ? { ranges: matches, current: match } : null), [findBar, matches, match])

  const replacing = ([from, to]: Match): Edit => ({ from, to, insert: finding.replacement })

  function openFind(bar: 'find' | 'replace') {
    const area = body.current
    const text = area?.text ?? ''
    const [selectionStart, selectionEnd] = area?.textSelection ?? [0, 0]
    const selected = text.slice(selectionStart, selectionEnd)
    const query = selected && !selected.includes('\n') && document.activeElement === area ? selected : finding.query
    if (!findBar) findFrom.current = selectionStart
    setFinding((f) => ({ ...f, query }))
    if (!findBar || query !== finding.query) setCurrent(nearest(matchesIn(text, query, finding.matchCase), findFrom.current))
    setReplaced(null)
    setFindBar((open) => (open === 'replace' ? open : bar))
    focusing.current = bar
  }

  useLayoutEffect(() => {
    const field = focusing.current && (focusing.current === 'replace' ? replaceField : findField).current
    if (!field) return
    focusing.current = null
    field.focus()
    field.select()
  })

  function refine(change: Partial<typeof finding>) {
    const next = { ...finding, ...change }
    setFinding(next)
    setReplaced(null)
    if ('query' in change || 'matchCase' in change) setCurrent(nearest(matchesIn(shownText, next.query, next.matchCase), findFrom.current))
  }

  function go(step: 1 | -1) {
    if (!matches.length) return
    setCurrent(stepped(match, step, matches.length, { wrap: true }))
  }

  useEffect(() => {
    const area = body.current
    if (!area || match < 0 || document.activeElement === area) return
    area.selectText(...matches[match])
  }, [matches, match])

  function replace() {
    if (match < 0 || running) return
    const edit = replacing(matches[match])
    const text = shownText.slice(0, edit.from) + edit.insert + shownText.slice(edit.to)
    body.current?.replaceText([edit])
    setCurrent(nearest(matchesIn(text, finding.query, finding.matchCase), edit.from + edit.insert.length))
    replaceField.current?.focus()
  }

  function replaceEvery() {
    if (running || !matches.length) return
    body.current?.replaceText(matches.map(replacing))
    setReplaced(matches.length)
    replaceField.current?.focus()
  }

  function closeFind() {
    const at = matches[match]
    setFindBar(null)
    setReplaced(null)
    body.current?.focus()
    if (at) body.current?.selectText(...at)
  }

  function onReplaceKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !(e.metaKey || e.ctrlKey)) (e.altKey ? replaceEvery : replace)()
    else if (e.key === 'Escape') closeFind()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return { findBar, finding, replaced, findField, replaceField, matches, match, found, openFind, refine, go, replace, replaceEvery, closeFind, onReplaceKey }
}
