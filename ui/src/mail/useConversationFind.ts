import { useEffect, useRef, useState, type RefObject } from 'react'
import { findIn, mark, reveal, unmark, type PageMatch } from './findInPage'
import { clamp } from '../../../server/numbers.ts'
import { stepped } from '../listKeys'

/**
 * ⌘F in the reader: finds in every message of the conversation, in `box`; `openAll` opens the folded messages as soon as
 * there is a query. The query is kept for the next time find opens.
 */
export function useConversationFind(box: RefObject<HTMLElement | null>, pane: () => HTMLElement | null | undefined, openAll: () => void) {
  const [finding, setFinding] = useState({ open: false, query: '', matchCase: false })
  const [matches, setMatches] = useState<PageMatch[]>([])
  const [match, setMatch] = useState(-1)
  // Incremented whenever the displayed content changes (a message loads or opens) so find searches again.
  const [changed, setChanged] = useState(0)
  const [asked, setAsked] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const looked = useRef('')

  function open() {
    setFinding((f) => ({ ...f, open: true }))
    if (finding.query) openAll()
    setAsked((n) => n + 1)
  }

  function look(change: Partial<typeof finding>) {
    const next = { ...finding, ...change }
    setFinding(next)
    if (next.query) openAll()
  }

  function go(step: 1 | -1) {
    if (matches.length) setMatch(stepped(match, step, matches.length, { wrap: true }))
  }

  function close() {
    setFinding((f) => ({ ...f, open: false }))
    setMatches([])
    setMatch(-1)
  }

  useEffect(() => {
    if (finding.open) (field.current?.focus(), field.current?.select())
  }, [asked])

  // Searches again when the query or the displayed content changes: for a new query it starts at the first match,
  // otherwise it keeps the current one.
  useEffect(() => {
    const container = box.current
    if (!finding.open || !container) return
    const hits = findIn(container, finding.query, finding.matchCase)
    const searched = `${finding.matchCase} ${finding.query}`
    setMatches(hits)
    setMatch((at) => (!hits.length ? -1 : looked.current !== searched ? 0 : clamp(at, 0, hits.length - 1)))
    looked.current = searched
  }, [finding, changed])

  // The content changes as messages load and open; the frames say when their mail is in (`frameReady`).
  useEffect(() => {
    const container = box.current
    if (!finding.open || !container) return
    let soon: ReturnType<typeof setTimeout> | undefined
    const again = () => (clearTimeout(soon), (soon = setTimeout(() => setChanged((n) => n + 1), 60)))
    const observer = new MutationObserver(again)
    observer.observe(container, { childList: true, subtree: true, characterData: true })
    return () => (observer.disconnect(), clearTimeout(soon))
  }, [finding.open])

  useEffect(() => {
    const container = box.current
    if (!container || !finding.open) return
    mark(container, matches, match)
    return () => unmark(container)
  }, [finding.open, matches, match])

  // Scrolls the current match into view, once per change of match.
  useEffect(() => {
    const scroller = pane()
    if (finding.open && matches[match] && scroller) reveal(matches[match], scroller)
  }, [match, finding.query, finding.matchCase, matches.length > 0])

  return {
    shown: finding.open,
    query: finding.query,
    matchCase: finding.matchCase,
    field,
    count: matches.length,
    at: match,
    look,
    go,
    open,
    close,
    frameReady: () => finding.open && setChanged((n) => n + 1),
  }
}
