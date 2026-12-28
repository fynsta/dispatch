import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { attachmentUrl } from '../api'
import { sideStepOf, stepped } from '../listKeys'
import { inField } from '../keys'
import { downloadBlob } from '../files'
import { notifyWindow } from '../toast'
import { LongText } from './LongText'
import { PdfPages } from './PdfPages'
import { resizeAround, useZoom } from './zoom'
import { Dialog } from '../components/Dialog'
import { FileName } from '../components/FileCard'
import { VideoPlayer } from '../components/VideoPlayer'
import { lookOf, type Look } from '../../../server/mail/filekinds.ts'
import { t } from '../i18n'
import { Action } from '../components/Action'
import type { Message, Summary } from '../../../server/api/mail.ts'

type File = Message['attachments'][number]

export type QuickLook = {
  shows: (file: { filename: string; contentType: string }) => boolean
  open: (summary: Summary, index: number) => void
  picture?: (url: string, filename: string) => void
}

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
  return <LongText className="file-viewer-text" text={text} more={(size) => t('… {size} more, which Save includes', { size })} />
}

export type Shown = { filename: string; url: string; look: Look; saves: boolean }

export const shownFiles = (summary: Summary, files: File[]): Shown[] =>
  files.flatMap((file) => {
    const look = lookOf(file)
    return look ? [{ filename: file.filename, url: attachmentUrl(summary, file.index), look, saves: true }] : []
  })

const MAX_ZOOM = 8

function Picture({ url, alt }: { url: string; alt: string }) {
  const box = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLImageElement>(null)
  const [width, setWidth] = useState<number | null>(null)

  const fittedWidth = () => {
    const { naturalWidth: w, naturalHeight: h } = picture.current!
    const { clientWidth, clientHeight } = box.current!
    return Math.min(w, clientWidth, (clientHeight * w) / h)
  }

  const zoomTo = (next: number | null, x: number, y: number) =>
    resizeAround(box.current!, picture.current!, x, y, () => setWidth(next !== null && next > fittedWidth() + 1 ? next : null))

  useZoom(box, (by, x, y) => {
    const { naturalWidth } = picture.current!
    if (naturalWidth) zoomTo(by === null ? null : Math.min(picture.current!.getBoundingClientRect().width * by, naturalWidth * MAX_ZOOM), x, y)
  })

  function toggleZoom(e: MouseEvent) {
    const { naturalWidth } = picture.current!
    if (!naturalWidth) return
    zoomTo(width !== null ? null : naturalWidth > fittedWidth() + 1 ? naturalWidth : naturalWidth * 2, e.clientX, e.clientY)
  }

  return (
    <div className={width === null ? 'file-viewer-picture' : 'file-viewer-picture zoomed'} ref={box}>
      <img ref={picture} src={url} alt={alt} referrerPolicy="no-referrer" style={width === null ? undefined : { width }} onClick={toggleZoom} />
    </div>
  )
}

export function FileViewer({ files, at, onClose }: { files: Shown[]; at: number; onClose: () => void }) {
  const [shown, setShown] = useState(at)
  const { filename, url, look, saves } = files[shown]
  const [filled, setFilled] = useState<{ save: () => Promise<Uint8Array<ArrayBuffer>> } | null>(null)
  const [attached, setAttached] = useState<Shown | null>(null)
  const many = files.length > 1

  function openAttached(name: string, content: Uint8Array<ArrayBuffer>) {
    const file = new Blob([content])
    const look = lookOf({ filename: name, contentType: '' })
    if (look) setAttached({ filename: name, url: URL.createObjectURL(file), look, saves: true })
    else downloadBlob(file, name)
  }

  function closeAttached() {
    URL.revokeObjectURL(attached!.url)
    setAttached(null)
  }

  function step(by: number) {
    setFilled(null)
    setShown((i) => stepped(i, by, files.length, { wrap: true }))
  }

  function saveFilled(e: MouseEvent) {
    if (!filled) return
    e.preventDefault()
    filled.save().then(
      (bytes) => downloadBlob(new Blob([bytes], { type: 'application/pdf' }), filename),
      () => notifyWindow(t('Couldn’t save the filled-in PDF.')),
    )
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const by = sideStepOf(e)
    if (by && many && !inField(e.target)) return void (e.preventDefault(), step(by))
    if (e.key === 'Escape' || (e.key === ' ' && e.target === e.currentTarget)) (e.preventDefault(), e.stopPropagation(), onClose())
  }

  return (
    <>
      <Dialog className="sheet file-viewer" label={filename} onClose={onClose} onKeyDown={onKeyDown}>
        <div className="file-viewer-head">
          <FileName filename={filename} className="file-viewer-name" />
          {many && (
            <>
              <span className="muted small">{t('{n} of {total}', { n: shown + 1, total: files.length })}</span>
              <Action icon={<ChevronLeft size={16} />} label={t('Previous file')} keys="←" onClick={() => step(-1)} />
              <Action icon={<ChevronRight size={16} />} label={t('Next file')} keys="→" onClick={() => step(1)} />
            </>
          )}
          {saves && (
            <a className="icon file-viewer-save" href={url} download={filename} aria-label={t('Save…')} title={t('Save…')} onClick={saveFilled}>
              <Download size={16} />
            </a>
          )}
        </div>
        <div className="file-viewer-body" key={url}>
          {look === 'picture' && <Picture url={url} alt={filename} />}
          {look === 'pdf' && <PdfPages url={url} label={filename} onFilled={(save) => setFilled((now) => now ?? { save })} onOpenFile={openAttached} />}
          {look === 'text' && <Text url={url} />}
          {look === 'audio' && <audio src={url} controls />}
          {look === 'video' && <VideoPlayer src={url} />}
        </div>
      </Dialog>
      {attached && <FileViewer files={[attached]} at={0} onClose={closeAttached} />}
    </>
  )
}
