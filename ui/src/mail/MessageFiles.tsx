import { Download } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useMeasured } from '../useMeasured'
import { attachmentUrl, thumbnailUrl } from '../api'
import { dragOut, FileCard, looking, sizeOf } from '../components/FileCard'
import { download } from '../files'
import { toClipboard } from '../clipboard'
import type { useContextMenu } from '../components/ContextMenu'
import { hasPages, isCalendarFile, isPass, isPicture, kindOf } from '../../../server/mail/filekinds.ts'
import { locale, t } from '../i18n'
import { useKey } from '../keys'
import { Action } from '../components/Action'
import { size } from '../../../server/text/sizes.ts'
import type { QuickLook } from './FileViewer'
import type { Message, Summary } from '../../../server/api/mail.js'

type File = Message['attachments'][number]

type ContextMenu = ReturnType<typeof useContextMenu>

export const hasPreview = (file: File) => !file.locked && hasPages(file.filename)

export const shownBelow = (file: File, message: Message) => Boolean((message.invite && isCalendarFile(file)) || (message.flights?.length && isPass(file)))

const aboutFile = (file: File) => (
  <>
    <strong>{file.filename}</strong>
    <span>{[kindOf(file.filename, file.contentType).label, sizeOf(file)].filter(Boolean).join(' · ')}</span>
  </>
)

function moveAmongFiles(e: KeyboardEvent<HTMLElement>) {
  if (e.key === 'Escape') return void (e.preventDefault(), e.stopPropagation(), e.currentTarget.blur())
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const all = [...(e.currentTarget.closest('.message-files')?.querySelectorAll<HTMLElement>('.file-card, .message-photo, .message-files-more') ?? [])]
  all[all.indexOf(e.currentTarget) + step]?.focus()
}

const MORE_WIDTH = 96

function useCardsFitting(count: number) {
  const row = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(count)
  useMeasured(
    row,
    (box) => {
      const card = box.querySelector<HTMLElement>('.file-card')?.offsetWidth ?? 0
      const gap = parseFloat(getComputedStyle(box).columnGap) || 0
      const room = box.clientWidth
      if (!card || !room) return setFit(count)
      const every = Math.floor((room + gap) / (card + gap))
      setFit(every >= count ? count : Math.max(1, Math.floor((room - MORE_WIDTH) / (card + gap))))
    },
    [count],
  )
  return { row, fit }
}

export function MessageFiles({ summary, message, previews, quickLook, onSaveAll, openMenu }: { summary: Summary; message: Message; previews: boolean; quickLook?: QuickLook; onSaveAll?: (summary: Summary) => void; openMenu: ContextMenu['openAt'] }) {
  const key = useKey()
  const files = message.attachments
  const [all, setAll] = useState(false)
  const { row, fit } = useCardsFitting(files.length)
  const pictures = files.every((f) => isPicture(f.contentType))
  const shown = all || pictures ? files : files.slice(0, fit)
  const total = size(files.reduce((sum, f) => sum + f.size, 0), { t, locale })
  const saveAll = onSaveAll && files.length > 1 ? () => onSaveAll(summary) : undefined
  const look = (f: File) => (quickLook?.shows(f) ? () => quickLook.open(summary, f.index) : undefined)

  function menu(f: File) {
    const group = t('File')
    const openFile = look(f)
    return (e: MouseEvent) => {
      e.preventDefault()
      openMenu(
        e.clientX,
        e.clientY,
        [
          ...(openFile ? [{ id: 'file-look', label: t('Preview'), group, keys: 'Space', run: openFile }] : []),
          { id: 'file-save', label: t('Save…'), group, run: () => download(attachmentUrl(summary, f.index), f.filename) },
          ...(saveAll ? [{ id: 'file-save-all', label: t('Save all {n} attachments…', { n: files.length }), group, keys: key('save-attachments'), run: saveAll }] : []),
          { id: 'file-copy-name', label: t('Copy name'), group, run: () => void toClipboard(f.filename) },
        ],
        aboutFile(f),
      )
    }
  }

  return (
    <div className="message-files">
      <div className={all ? 'message-files-row all' : 'message-files-row'} ref={row}>
        {shown.map((f) => {
          const url = attachmentUrl(summary, f.index)
          return pictures ? (
            <a key={f.index} className="message-photo" title={f.filename} href={url} download={f.filename} onDragStart={dragOut(f, url)} onContextMenu={menu(f)} {...looking(look(f), moveAmongFiles)}>
              <img src={url} alt={f.filename} draggable={false} />
            </a>
          ) : (
            <FileCard key={f.index} file={f} meta={shownBelow(f, message) ? t('Shown below') : undefined} href={url} preview={previews && hasPreview(f) ? thumbnailUrl(summary, f.index) : undefined} onLook={look(f)} onKeyDown={moveAmongFiles} onContextMenu={menu(f)} />
          )
        })}
        {shown.length < files.length && (
          <button className="message-files-more" onClick={() => setAll(true)} onKeyDown={moveAmongFiles}>
            {t('+{n} more', { n: files.length - shown.length })}
          </button>
        )}
      </div>
      {saveAll && (
        <Action
          className="message-files-save"
          icon={<Download size={15} />}
          label={t('Save all')}
          tip={t('Save all {n} attachments in one folder ({size})', { n: files.length, size: total })}
          keys={key('save-attachments')}
          onClick={saveAll}
        />
      )}
    </div>
  )
}
