import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { FindBar } from '../components/FindBar'
import { t } from '../i18n'
import { drawPage, openPdf, putBlankAt, putBlankBeside, servicesOf, type Drawing, type Services } from './pdf'
import { closeNotes, isOnNote } from './pdfAnnotations'
import { usePdfFind } from './usePdfFind'
import { resizeAround, useZoom } from './zoom'

const MAX_ZOOM = 4
const SETTLED_MS = 200

function Page({ pdf, number, zoom, services, onDrawn }: { pdf: PDFDocumentProxy; number: number; zoom: number; services: Services; onDrawn: () => void }) {
  const holder = useRef<HTMLDivElement>(null)
  const [ratio, setRatio] = useState<number | null>(null)

  useEffect(() => {
    let gone = false
    let near: IntersectionObserver | undefined
    let drawing: Drawing | undefined

    function draw(page: PDFPageProxy) {
      const begun = drawPage(page, holder.current!.clientWidth, services)
      drawing = begun
      begun.layers.then(
        (layers) => drawing === begun && (holder.current!.replaceChildren(...layers), onDrawn()),
        () => {},
      )
    }

    function stop() {
      drawing?.cancel()
      drawing = undefined
    }

    function free() {
      stop()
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
      stop()
    }
  }, [pdf, number, zoom])

  return <div ref={holder} className="pdf-page" role="group" style={ratio ? { aspectRatio: ratio } : undefined} aria-label={t('Page {n}', { n: number })} />
}

type Props = {
  url: string
  label: string
  onFilled: (save: () => Promise<Uint8Array<ArrayBuffer>>) => void
  onOpenFile: (filename: string, content: Uint8Array<ArrayBuffer>) => void
}

export function PdfPages({ url, label, onFilled, onOpenFile }: Props) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [failed, setFailed] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [drawnAt, setDrawnAt] = useState(1)
  const box = useRef<HTMLDivElement>(null)
  const sheets = useRef<HTMLDivElement>(null)
  const services = useMemo(() => pdf && servicesOf(pdf, (page) => sheets.current!.children[page - 1]?.scrollIntoView(), onOpenFile), [pdf])
  const [drawn, setDrawn] = useState(0)
  const pageDrawn = useCallback(() => setDrawn((n) => n + 1), [])
  const find = usePdfFind(pdf, box, sheets, drawn)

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
  if (!pdf || !services) return <span className="spinner" />
  return (
    <div className="pdf-viewer">
      {find.shown && (
        <FindBar
          className="pdf-find"
          field={find.field}
          placeholder={t('Find in the PDF')}
          query={find.query}
          matchCase={find.matchCase}
          count={find.count}
          at={find.at}
          onQuery={(query) => find.look({ query })}
          onMatchCase={(matchCase) => find.look({ matchCase })}
          onGo={find.go}
          onClose={find.close}
        />
      )}
      <div
        className="pdf-pages"
        ref={box}
        role="document"
        aria-label={label}
        tabIndex={-1}
        onPointerDown={(e) => {
          putBlankAt(e.target as Element, e.clientX, e.clientY)
          if (!isOnNote(e.target as Element)) closeNotes(e.currentTarget)
        }}
        onPointerMove={(e) => e.buttons === 1 && putBlankBeside(e.target as Element)}
        onKeyDownCapture={(e) => e.key === 'Escape' && closeNotes(e.currentTarget) && e.stopPropagation()}
      >
        <div className="pdf-sheets" ref={sheets} style={{ '--zoom': zoom } as CSSProperties} onInput={() => onFilled(() => pdf.saveDocument())}>
          {Array.from({ length: pdf.numPages }, (_, i) => (
            <Page key={i} pdf={pdf} number={i + 1} zoom={drawnAt} services={services} onDrawn={pageDrawn} />
          ))}
        </div>
      </div>
    </div>
  )
}
