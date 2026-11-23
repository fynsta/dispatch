import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { attachmentUrl } from '../api'
import { Dialog } from '../components/Dialog'
import { FileName } from '../components/FileCard'
import { VideoPlayer } from '../components/VideoPlayer'
import { lookOf, type Look } from '../../../server/mail/filekinds.ts'
import { t } from '../i18n'
import { titled } from '../keys'
import type { Message, Summary } from '../../../server/api/mail.js'

type File = Message['attachments'][number]

/** Quick Look on a message's files: whether a file can be looked at, and looking at it; and at a picture in its text. */
export type QuickLook = {
  shows: (file: { filename: string; contentType: string }) => boolean
  open: (summary: Summary, index: number) => void
  picture?: (url: string, filename: string) => void
}

/** Characters of a text shown; Save has the rest. */
const SHOWN = 500_000

function Text({ url }: { url: string }) {
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const stop = new AbortController()
    fetch(url, { signal: stop.signal })
      .then((r) => (r.ok ? r.text() : Promise.reject()))
      .then(setText, () => !stop.signal.aborted && setFailed(true))
    return () => stop.abort()
  }, [url])
  if (failed) return <div className="error">{t('This file couldn’t be shown.')}</div>
  if (text === null) return <span className="spinner" />
  return <pre className="file-viewer-text">{text.length > SHOWN ? `${text.slice(0, SHOWN)}\n\n…` : text}</pre>
}

/** What the viewer shows: a message's file, which can be saved, or a picture in its text, which can't. */
export type Shown = { filename: string; url: string; look: Look; saves: boolean }

/** A message's files the window can show, as the viewer takes them. */
export const shownFiles = (summary: Summary, files: File[]): Shown[] =>
  files.flatMap((file) => {
    const look = lookOf(file)
    return look ? [{ filename: file.filename, url: attachmentUrl(summary, file.index), look, saves: true }] : []
  })

// How far a picture zooms in, as a multiple of its own size.
const MOST = 8

/**
 * A picture fitted to its box. A click zooms to its own size (twice that for a small one) where it was clicked, and
 * another back to fit; pinching zooms in steps between. Zoomed, the box scrolls.
 */
function Picture({ url, alt }: { url: string; alt: string }) {
  const box = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLImageElement>(null)
  const [width, setWidth] = useState<number | null>(null)

  const fitted = () => {
    const { naturalWidth: w, naturalHeight: h } = picture.current!
    const { clientWidth, clientHeight } = box.current!
    return Math.min(w, clientWidth, (clientHeight * w) / h)
  }

  /** Zooms to `next` pixels wide (null fits), keeping the point at x, y where it is. */
  function zoomTo(next: number | null, x: number, y: number) {
    const before = picture.current!.getBoundingClientRect()
    const across = (x - before.left) / before.width
    const down = (y - before.top) / before.height
    flushSync(() => setWidth(next !== null && next > fitted() + 1 ? next : null))
    const after = picture.current!.getBoundingClientRect()
    box.current!.scrollLeft += after.left + across * after.width - x
    box.current!.scrollTop += after.top + down * after.height - y
  }

  useEffect(() => {
    const scroller = box.current!
    // Pinching reaches the page as a wheel with Ctrl held.
    const pinch = (e: WheelEvent) => {
      if (!e.ctrlKey || !picture.current?.naturalWidth) return
      e.preventDefault()
      const now = picture.current.getBoundingClientRect().width
      zoomTo(Math.min(now * Math.exp(-e.deltaY / 100), picture.current.naturalWidth * MOST), e.clientX, e.clientY)
    }
    scroller.addEventListener('wheel', pinch, { passive: false })
    return () => scroller.removeEventListener('wheel', pinch)
  }, [])

  function click(e: MouseEvent) {
    const { naturalWidth } = picture.current!
    if (!naturalWidth) return
    zoomTo(width !== null ? null : naturalWidth > fitted() + 1 ? naturalWidth : naturalWidth * 2, e.clientX, e.clientY)
  }

  return (
    <div className={width === null ? 'file-viewer-picture' : 'file-viewer-picture zoomed'} ref={box}>
      <img ref={picture} src={url} alt={alt} referrerPolicy="no-referrer" style={width === null ? undefined : { width }} onClick={click} />
    </div>
  )
}

/** A message's file, or a picture in its text, shown in the window, with ← and → to the others shown with it. */
export function FileViewer({ files, at, onClose }: { files: Shown[]; at: number; onClose: () => void }) {
  const [shown, setShown] = useState(at)
  const { filename, url, look, saves } = files[shown]
  const many = files.length > 1
  const step = (by: number) => setShown((i) => (i + by + files.length) % files.length)

  function keys(e: KeyboardEvent<HTMLElement>) {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (by && many) return void (e.preventDefault(), step(by))
    // Space closes as it opened, unless a player has it.
    if (e.key === ' ' && e.target === e.currentTarget) (e.preventDefault(), onClose())
  }

  return (
    <Dialog className="sheet file-viewer" label={filename} onClose={onClose} onKeyDown={keys}>
      <div className="file-viewer-head">
        <FileName filename={filename} className="file-viewer-name" />
        {many && (
          <>
            <span className="muted small">{t('{n} of {total}', { n: shown + 1, total: files.length })}</span>
            <button className="icon" aria-label={t('Previous file')} title={titled(t('Previous file'), '←')} onClick={() => step(-1)}>
              <ChevronLeft size={16} />
            </button>
            <button className="icon" aria-label={t('Next file')} title={titled(t('Next file'), '→')} onClick={() => step(1)}>
              <ChevronRight size={16} />
            </button>
          </>
        )}
        {saves && (
          <a className="icon file-viewer-save" href={url} download={filename} aria-label={t('Save…')} title={t('Save…')}>
            <Download size={16} />
          </a>
        )}
      </div>
      <div className="file-viewer-body" key={url}>
        {look === 'picture' && <Picture url={url} alt={filename} />}
        {look === 'pdf' && <iframe src={`${url}&view=1`} title={filename} />}
        {look === 'text' && <Text url={url} />}
        {look === 'audio' && <audio src={url} controls />}
        {look === 'video' && <VideoPlayer src={url} />}
      </div>
    </Dialog>
  )
}
