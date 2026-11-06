import { Download } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { attachmentUrl, thumbnailUrl, type Message, type Summary } from '../api'
import { dragOut, FileCard } from '../components/FileCard'
import { hasPages, isPicture } from '../components/fileKind'
import { t } from '../i18n'
import { titled, useKey } from '../keys'
import { size } from '../compose/largest'

type File = Message['attachments'][number]

/** Whether a card above `message` already shows `file`: its invitation, or its boarding pass. */
export function shownAbove(file: File, message: Message) {
  const invitation = /^(text\/calendar|application\/ics)$/i.test(file.contentType) || /\.ics$/i.test(file.filename)
  const pass = /^application\/vnd\.apple\.pkpass$/i.test(file.contentType) || /\.pkpass$/i.test(file.filename)
  return Boolean((message.invite && invitation) || (message.flights?.length && pass))
}

/** Arrows move between a message's files, Esc leaves them for the message. */
function moveAmongFiles(e: KeyboardEvent<HTMLElement>) {
  if (e.key === 'Escape') return void (e.preventDefault(), e.stopPropagation(), e.currentTarget.blur())
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const all = [...(e.currentTarget.closest('.message-files')?.querySelectorAll<HTMLElement>('.file-card, .message-photo, .message-files-more') ?? [])]
  all[all.indexOf(e.currentTarget) + step]?.focus()
}

/** Room "+N more" takes at the end of a row that doesn't hold every card. */
const MORE_WIDTH = 96

/** How many cards to show on the row's one line, leaving room for "+N more" when some are left out; all while nothing is laid out. */
function useFit(count: number) {
  const row = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(count)
  useLayoutEffect(() => {
    const box = row.current
    if (!box) return
    const measure = () => {
      const card = box.querySelector<HTMLElement>('.file-card')?.offsetWidth ?? 0
      const gap = parseFloat(getComputedStyle(box).columnGap) || 0
      const room = box.clientWidth
      if (!card || !room) return setFit(count)
      const every = Math.floor((room + gap) / (card + gap))
      setFit(every >= count ? count : Math.max(1, Math.floor((room - MORE_WIDTH) / (card + gap))))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [count])
  return { row, fit }
}

/** A message's files in one line above its text; a message of only pictures shows them as thumbnails. */
export function MessageFiles({ summary, message, thumbnails, onQuickLook, onSaveAll, onMenu }: { summary: Summary; message: Message; thumbnails?: boolean; onQuickLook?: (summary: Summary, index: number) => void; onSaveAll?: (summary: Summary) => void; onMenu: (file: File, x: number, y: number) => void }) {
  const key = useKey()
  const files = message.attachments
  const [all, setAll] = useState(false)
  const { row, fit } = useFit(files.length)
  const pictures = files.every((f) => isPicture(f.contentType))
  const shown = all || pictures ? files : files.slice(0, fit)
  const total = size(files.reduce((sum, f) => sum + f.size, 0))
  const look = (f: File) => onQuickLook && (() => onQuickLook(summary, f.index))
  const menu = (f: File) => (e: MouseEvent) => (e.preventDefault(), onMenu(f, e.clientX, e.clientY))
  return (
    <div className="message-files">
      <div className={all ? 'message-files-row all' : 'message-files-row'} ref={row}>
        {shown.map((f) =>
          pictures ? (
            <a key={f.index} className="message-photo" href={attachmentUrl(summary, f.index)} download={f.filename} onDragStart={dragOut(f, attachmentUrl(summary, f.index))} onContextMenu={menu(f)} onKeyDown={(e) => (onQuickLook && e.key === ' ' ? (e.preventDefault(), e.stopPropagation(), onQuickLook(summary, f.index)) : moveAmongFiles(e))}>
              <img src={attachmentUrl(summary, f.index)} alt={f.filename} draggable={false} />
            </a>
          ) : (
            <FileCard key={f.index} file={f} meta={shownAbove(f, message) ? t('Shown above') : undefined} href={attachmentUrl(summary, f.index)} preview={thumbnails && !f.locked && hasPages(f.filename, f.contentType) ? thumbnailUrl(summary, f.index) : undefined} onLook={look(f)} onKeyDown={moveAmongFiles} onContextMenu={menu(f)} />
          ),
        )}
        {shown.length < files.length && (
          <button className="message-files-more" onClick={() => setAll(true)} onKeyDown={moveAmongFiles}>
            {t('+{n} more', { n: files.length - shown.length })}
          </button>
        )}
      </div>
      {onSaveAll && files.length > 1 && (
        <button className="icon message-files-save" aria-label={t('Save all')} title={titled(t('Save all {n} attachments in one folder ({size})', { n: files.length, size: total }), key('save-attachments'))} onClick={() => onSaveAll(summary)}>
          <Download size={15} />
        </button>
      )}
    </div>
  )
}
