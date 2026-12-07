import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { t } from '../i18n'
import { linksIn, openPdf, writePageLinks, writePageText, type Links } from './pdf'
import { resizeAround, useZoom } from './zoom'

const MAX_ZOOM = 4
const SETTLED_MS = 200

function Page({ pdf, number, zoom, links }: { pdf: PDFDocumentProxy; number: number; zoom: number; links: Links }) {
  const holder = useRef<HTMLDivElement>(null)
  const [ratio, setRatio] = useState<number | null>(null)

  useEffect(() => {
    let gone = false
    let near: IntersectionObserver | undefined
    let drawing: RenderTask | undefined

    function draw(page: PDFPageProxy) {
      const sheet = document.createElement('canvas')
      const text = document.createElement('div')
      text.className = 'pdf-text'
      const annotations = document.createElement('div')
      annotations.className = 'pdf-annotations'
      const scale = holder.current!.clientWidth / page.getViewport({ scale: 1 }).width
      const viewport = page.getViewport({ scale: scale * devicePixelRatio })
      const shown = page.getViewport({ scale })
      sheet.width = viewport.width
      sheet.height = viewport.height
      drawing = page.render({ canvas: sheet, viewport })
      Promise.all([drawing.promise, writePageText(page, text, shown), writePageLinks(page, annotations, shown, links)]).then(
        () => holder.current?.replaceChildren(sheet, text, annotations),
        () => {},
      )
    }

    function free() {
      drawing?.cancel()
      holder.current!.replaceChildren()
    }

    pdf.getPage(number).then((page) => {
      if (gone) return
      const { width, height } = page.getViewport({ scale: 1 })
      setRatio(width / height)
      near = new IntersectionObserver(([entry]) => (entry.isIntersecting ? draw(page) : free()), {
        root: holder.current!.closest('.pdf-pages'),
        rootMargin: '100% 0px',
      })
      near.observe(holder.current!)
    })
    return () => {
      gone = true
      near?.disconnect()
      drawing?.cancel()
    }
  }, [pdf, number, zoom])

  return <div ref={holder} className="pdf-page" role="group" style={ratio ? { aspectRatio: ratio } : undefined} aria-label={t('Page {n}', { n: number })} />
}

export function PdfPages({ url, label }: { url: string; label: string }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [failed, setFailed] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [drawnAt, setDrawnAt] = useState(1)
  const box = useRef<HTMLDivElement>(null)
  const sheets = useRef<HTMLDivElement>(null)
  const links = useMemo(() => pdf && linksIn(pdf, (page) => sheets.current!.children[page - 1]?.scrollIntoView()), [pdf])

  useEffect(() => {
    const task = openPdf(url)
    task.then((loading) => loading.promise).then(setPdf, () => setFailed(true))
    return () => void task.then((loading) => loading.destroy())
  }, [url])

  useEffect(() => {
    const settled = setTimeout(() => setDrawnAt(zoom), SETTLED_MS)
    return () => clearTimeout(settled)
  }, [zoom])

  useZoom(box, (by, x, y) => resizeAround(box.current!, sheets.current!, x, y, () => setZoom((now) => (by === null ? 1 : Math.min(Math.max(now * by, 1), MAX_ZOOM)))))

  if (failed) return <div className="error">{t('This file couldn’t be shown.')}</div>
  if (!pdf || !links) return <span className="spinner" />
  return (
    <div className="pdf-pages" ref={box} role="document" aria-label={label} tabIndex={-1}>
      <div className="pdf-sheets" ref={sheets} style={{ '--zoom': zoom } as CSSProperties}>
        {Array.from({ length: pdf.numPages }, (_, i) => (
          <Page key={i} pdf={pdf} number={i + 1} zoom={drawnAt} links={links} />
        ))}
      </div>
    </div>
  )
}
