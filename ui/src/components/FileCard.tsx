import { Eye, FileLock } from 'lucide-react'
import type { DragEvent, KeyboardEvent, MouseEvent } from 'react'
import { t } from '../i18n'
import { titled } from '../keys'
import { size } from '../compose/largest'
import { isPicture, kindOf, nameParts } from './fileKind'
import { safeName } from '../mail/mailfiles'

export type CardFile = { filename: string; contentType: string; size: number; locked?: boolean }

/**
 * Lets a file be dragged out of the window into the Finder or another app as the file itself. Chromium reads the
 * DownloadURL as type:name:address, so a colon in the sender's name or type would let them choose the address.
 */
export function dragOut(file: CardFile, href: string) {
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(file.contentType) ? file.contentType : 'application/octet-stream'
  return (e: DragEvent) => e.dataTransfer.setData('DownloadURL', `${type}:${safeName(file.filename) || 'attachment'}:${new URL(href, location.href)}`)
}

/** A file as a card: its kind (or, for a picture, a thumbnail), its name shortened in the middle, and its size. Clicking saves it. */
export function FileCard({ file, href, onLook, onKeyDown, onContextMenu }: { file: CardFile; href: string; onLook?: () => void; onKeyDown?: (e: KeyboardEvent<HTMLAnchorElement>) => void; onContextMenu?: (e: MouseEvent) => void }) {
  const { label, tone } = kindOf(file.filename, file.contentType)
  const { stem, ext } = nameParts(file.filename)
  return (
    <span className="file-card-wrap" onContextMenu={onContextMenu}>
      <a
        className="file-card"
        data-tone={tone}
        href={href}
        download={file.filename}
        title={file.locked ? t('Password-protected: nothing has checked what is in it') : undefined}
        onKeyDown={(e) => (onLook && e.key === ' ' ? (e.preventDefault(), e.stopPropagation(), onLook()) : onKeyDown?.(e))}
        onDragStart={dragOut(file, href)}
      >
        {isPicture(file.contentType) ? (
          <img className="file-card-thumb" src={href} alt="" draggable={false} />
        ) : (
          <span className="file-card-kind" aria-hidden>
            {file.locked ? <FileLock size={15} /> : label}
          </span>
        )}
        <span className="file-card-text">
          <span className="file-card-name">
            <span className="file-card-stem">{stem}</span>
            {ext}
          </span>
          <span className="file-card-meta">{file.locked ? t('Password-protected · {size}', { size: size(file.size) }) : size(file.size)}</span>
        </span>
      </a>
      {onLook && (
        <button className="icon file-card-look" tabIndex={-1} title={titled(t('Quick Look'), 'Space')} aria-label={t('Quick Look {file}', { file: file.filename })} onClick={onLook}>
          <Eye size={14} />
        </button>
      )}
    </span>
  )
}
