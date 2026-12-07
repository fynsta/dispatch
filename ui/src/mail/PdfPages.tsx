import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { t } from '../i18n'
import { openPdf } from './pdf'

function Page({ pdf, number }: { pdf: PDFDocumentProxy; number: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ratio, setRatio] = useState<number | null>(null)

  useEffect(() => {
    let gone = false
    let near: IntersectionObserver | undefined
    let drawing: RenderTask | undefined

    function draw(page: PDFPageProxy) {
      const { width } = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: (canvas.current!.clientWidth * devicePixelRatio) / width })
      canvas.current!.width = viewport.width
      canvas.current!.height = viewport.height
      drawing = page.render({ canvas: canvas.current!, viewport })
      drawing.promise.catch(() => {})
    }

    function free() {
      drawing?.cancel()
      canvas.current!.width = canvas.current!.height = 0
    }

    pdf.getPage(number).then((page) => {
      if (gone) return
      const { width, height } = page.getViewport({ scale: 1 })
      setRatio(width / height)
      near = new IntersectionObserver(([entry]) => (entry.isIntersecting ? draw(page) : free()), { root: canvas.current!.parentElement, rootMargin: '100% 0px' })
      near.observe(canvas.current!)
    })
    return () => {
      gone = true
      near?.disconnect()
      drawing?.cancel()
    }
  }, [pdf, number])

  return <canvas ref={canvas} className="pdf-page" style={ratio ? { aspectRatio: ratio } : undefined} aria-label={t('Page {n}', { n: number })} />
}

export function PdfPages({ url, label }: { url: string; label: string }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const task = openPdf(url)
    task.then((loading) => loading.promise).then(setPdf, () => setFailed(true))
    return () => void task.then((loading) => loading.destroy())
  }, [url])

  if (failed) return <div className="error">{t('This file couldn’t be shown.')}</div>
  if (!pdf) return <span className="spinner" />
  return (
    <div className="pdf-pages" role="document" aria-label={label} tabIndex={-1}>
      {Array.from({ length: pdf.numPages }, (_, i) => (
        <Page key={i} pdf={pdf} number={i + 1} />
      ))}
    </div>
  )
}
