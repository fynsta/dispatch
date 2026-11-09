import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { attachmentUrl } from '../api'
import { Dialog } from '../components/Dialog'
import { FileName } from '../components/FileCard'
import { VideoPlayer } from '../components/VideoPlayer'
import { lookOf } from '../../../server/mail/filekinds.ts'
import { t } from '../i18n'
import { titled } from '../keys'
import type { Message, Summary } from '../../../server/api/mail.js'

type File = Message['attachments'][number]

/** Quick Look on a message's files: whether a file can be looked at, and looking at it. */
export type QuickLook = { shows: (file: { filename: string; contentType: string }) => boolean; open: (summary: Summary, index: number) => void }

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

/** A message's file shown in the window, with ← and → to its other files the window can show. */
export function FileViewer({ summary, files, at, onClose }: { summary: Summary; files: File[]; at: number; onClose: () => void }) {
  const [shown, setShown] = useState(at)
  const file = files[shown]
  const url = attachmentUrl(summary, file.index)
  const many = files.length > 1
  const step = (by: number) => setShown((i) => (i + by + files.length) % files.length)

  function keys(e: KeyboardEvent<HTMLElement>) {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (by && many) return void (e.preventDefault(), step(by))
    // Space closes as it opened, unless a player has it.
    if (e.key === ' ' && e.target === e.currentTarget) (e.preventDefault(), onClose())
  }

  const look = lookOf(file)
  return (
    <Dialog className="sheet file-viewer" label={file.filename} onClose={onClose} onKeyDown={keys}>
      <div className="file-viewer-head">
        <FileName filename={file.filename} className="file-viewer-name" />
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
        <a className="icon file-viewer-save" href={url} download={file.filename} aria-label={t('Save…')} title={t('Save…')}>
          <Download size={16} />
        </a>
      </div>
      <div className="file-viewer-body" key={url}>
        {look === 'picture' && <img src={url} alt={file.filename} />}
        {look === 'pdf' && <iframe src={`${url}&view=1`} title={file.filename} />}
        {look === 'text' && <Text url={url} />}
        {look === 'audio' && <audio src={url} controls />}
        {look === 'video' && <VideoPlayer src={url} />}
      </div>
    </Dialog>
  )
}
