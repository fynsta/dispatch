import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { inAnotherDialog } from '../components/Dialog'
import { matchesIn } from '../find'
import { Keys, keyOf } from '../keys'
import { stepped } from '../listKeys'
import { mark, reveal, unmark } from './findInPage'
import { pageText } from '../../../server/mail/pdfPages.ts'

type Found = { page: number; start: number; end: number }

const WORDS = '.textLayer, .annotationTextContent'
const LINE_START = 'br, .annotationTextContent > span'

function rangeIn(page: Element, { start, end }: Found) {
  const range = document.createRange()
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) =>
    node.parentElement!.closest(WORDS) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
  )
  let at = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element && node.matches(LINE_START)) at += 1
    if (!(node instanceof Text)) continue
    if (start >= at && start < at + node.length) range.setStart(node, start - at)
    if (end > at && end <= at + node.length) return (range.setEnd(node, end - at), range)
    at += node.length
  }
  return null
}

const textsOf = (pdf: PDFDocumentProxy) => Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1).then(pageText)))

export function usePdfFind(pdf: PDFDocumentProxy | null, box: RefObject<HTMLElement | null>, sheets: RefObject<HTMLElement | null>, drawn: number) {
  const [finding, setFinding] = useState({ open: false, query: '', matchCase: false })
  const [texts, setTexts] = useState<string[]>([])
  const [at, setAt] = useState(0)
  const [asked, setAsked] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const revealing = useRef(false)
  const before = useRef<HTMLElement | null>(null)
  const keymap = useContext(Keys)

  const found = useMemo(
    () => (finding.open ? texts.flatMap((text, i) => matchesIn(text, finding.query, finding.matchCase).map(([start, end]) => ({ page: i + 1, start, end }))) : []),
    [texts, finding],
  )

  function open() {
    if (!finding.open) before.current = document.activeElement as HTMLElement | null
    setFinding((f) => ({ ...f, open: true }))
    setAsked((n) => n + 1)
    if (pdf && !texts.length) textsOf(pdf).then(setTexts, () => {})
  }

  function look(change: Partial<typeof finding>) {
    setFinding((f) => ({ ...f, ...change }))
    setAt(0)
    revealing.current = true
  }

  function close() {
    setFinding((f) => ({ ...f, open: false }))
    before.current?.focus()
  }

  function go(step: 1 | -1) {
    if (!found.length) return
    setAt((i) => stepped(i, step, found.length, { wrap: true }))
    revealing.current = true
  }

  useLayoutEffect(() => {
    const keys = (e: KeyboardEvent) => keymap['find-in']?.includes(keyOf(e) ?? '') && !inAnotherDialog(e.target, box.current) && (e.preventDefault(), open())
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  useEffect(() => {
    if (finding.open) (field.current?.focus(), field.current?.select())
  }, [asked])

  useLayoutEffect(() => {
    const root = sheets.current
    if (!root || !found.length) return
    const ranges = found.map((match) => rangeIn(root.children[match.page - 1], match))
    const shown = ranges.flatMap((range) => (range ? [{ range, frame: null }] : []))
    const current = ranges[at]
    mark(root, shown, shown.findIndex((match) => match.range === current))
    if (revealing.current && current) (reveal({ range: current, frame: null }, box.current!), (revealing.current = false))
    else if (revealing.current) root.children[found[at].page - 1]?.scrollIntoView({ block: 'center' })
    return () => unmark(root)
  }, [found, at, drawn])

  return {
    shown: finding.open,
    query: finding.query,
    matchCase: finding.matchCase,
    field,
    count: found.length,
    at,
    look,
    go,
    close,
  }
}
