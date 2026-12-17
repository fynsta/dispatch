import { Download, FileIcon, FileLock, Paperclip, X } from 'lucide-react'
import { useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { locale, t, tn } from '../i18n'
import { size } from '../../../server/text/sizes.ts'
import { Action } from './Action'
import { fileType, isPicture, kindOf } from '../../../server/mail/filekinds.ts'
import { nameParts, safeName } from '../../../server/text/filenames.ts'

type CardFile = { filename: string; contentType: string; size: number; locked?: boolean; pages?: number }

export const sizeOf = (file: CardFile) => [file.pages && tn(file.pages, '{n} page', '{n} pages'), size(file.size, { t, locale })].filter(Boolean).join(' · ')

export const downloadUrl = (type: string, name: string, href: string) => `${fileType(type)}:${safeName(name)}:${new URL(href, location.href)}`

export function dragOut(file: CardFile, href: string) {
  return (e: DragEvent) => e.dataTransfer.setData('DownloadURL', downloadUrl(file.contentType, file.filename, href))
}

export const attachmentCount = (n: number) => tn(n, '{n} attachment', '{n} attachments')

export const looking = (onLook: (() => void) | undefined, onKeyDown?: (e: KeyboardEvent<HTMLAnchorElement>) => void) => ({
  onClick: onLook && ((e: MouseEvent) => (e.preventDefault(), onLook())),
  onKeyDown: (e: KeyboardEvent<HTMLAnchorElement>) => (onLook && e.key === ' ' ? (e.preventDefault(), e.stopPropagation(), onLook()) : onKeyDown?.(e)),
})

export function FileCount({ n }: { n: number }) {
  return (
    <span className="folded-files"role="img" aria-label={attachmentCount(n)} title={attachmentCount(n)}>
      <Paperclip size={12} aria-hidden />
      {n}
    </span>
  )
}

export function FileKind({ filename, contentType, locked }: { filename: string; contentType: string; locked?: boolean }) {
  const { label, tone } = kindOf(filename, contentType)
  return (
    <span className="file-kind" data-tone={tone} aria-hidden>
      {locked ? <FileLock size={15} /> : label || <FileIcon size={15} />}
    </span>
  )
}

export function FileName({ filename, className }: { filename: string; className: string }) {
  const { stem, ext } = nameParts(filename)
  return (
    <span className={className}>
      <span className="file-name-stem">{stem}</span>
      {ext}
    </span>
  )
}

function FileFace({ file, picture, meta }: { file: CardFile; picture?: string; meta?: string }) {
  const [failed, setFailed] = useState<string>()
  return (
    <>
      {picture && failed !== picture ? <img className="file-card-thumb" src={picture} alt="" draggable={false} onError={() => setFailed(picture)} /> : <FileKind {...file} />}
      <span className="file-card-text">
        <FileName filename={file.filename} className="file-card-name" />
        {meta && <span className="file-card-meta">{meta}</span>}
      </span>
    </>
  )
}

export function FileCard({ file, href, preview, meta, onLook, onKeyDown, onContextMenu }: { file: CardFile; href: string; preview?: string; meta?: string; onLook?: () => void; onKeyDown?: (e: KeyboardEvent<HTMLAnchorElement>) => void; onContextMenu?: (e: MouseEvent) => void }) {
  return (
    <span className="file-card-wrap" onContextMenu={onContextMenu}>
      <a
        className="file-card"
        href={href}
        download={file.filename}
        data-locked={file.locked || undefined}
        title={file.locked ? `${file.filename}\n${t('Password-protected: nothing has checked what is in it')}` : file.filename}
        {...looking(onLook, onKeyDown)}
        onDragStart={dragOut(file, href)}
      >
        <FileFace file={file} picture={isPicture(file.contentType) ? href : preview} meta={file.locked ? t('Password-protected') : meta} />
      </a>
      {onLook && (
        <a className="icon file-card-tool" href={href} download={file.filename} tabIndex={-1} draggable={false} title={t('Download')} aria-label={t('Download {file}', { file: file.filename })}>
          <Download size={14} />
        </a>
      )}
    </span>
  )
}

export function AddedFileCard({ file, href, picture, meta, busy, onLook, onRemove, onContextMenu }: { file: CardFile; href?: string; picture?: string; meta?: string; busy?: string; onLook?: () => void; onRemove?: () => void; onContextMenu?: (e: MouseEvent) => void }) {
  const className = busy ? 'file-card arriving' : 'file-card'
  const face = <FileFace file={file} picture={picture} meta={busy ?? meta ?? size(file.size, { t, locale })} />
  const onWeb = href && /^https?:/i.test(href)
  return (
    <span className="file-card-wrap" onContextMenu={onContextMenu}>
      {href && !busy ? (
        onWeb ? (
          <a className={className} href={href} target="_blank" rel="noreferrer">
            {face}
          </a>
        ) : (
          <a className={className} href={href} download={file.filename} onDragStart={dragOut(file, href)}>
            {face}
          </a>
        )
      ) : onLook && !busy ? (
        <button type="button" className={className} title={file.filename} onClick={onLook}>
          {face}
        </button>
      ) : (
        <span className={className} aria-busy={Boolean(busy)}>
          {face}
        </span>
      )}
      {onRemove && (
        <Action className="file-card-tool" icon={<X size={14} />} label={t('Remove {file}', { file: file.filename })} tip={t('Remove')} onClick={onRemove} />
      )}
    </span>
  )
}
