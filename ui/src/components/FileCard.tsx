import { Download, FileIcon, FileLock, Paperclip, X } from 'lucide-react'
import { useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { t, tn } from '../i18n'
import { size } from '../sizes'
import { Action } from './Action'
import { fileType, isPicture, kindOf } from '../../../server/mail/filekinds.ts'
import { nameParts, safeName } from '../../../server/text/filenames.ts'

type CardFile = { filename: string; contentType: string; size: number; locked?: boolean; pages?: number }

/** A file's size, after how many pages it has where that is known. */
export const sizeOf = (file: CardFile) => [file.pages && tn(file.pages, '{n} page', '{n} pages'), size(file.size)].filter(Boolean).join(' · ')

/**
 * What a drag out of the window carries for the Finder or another app to save as the file itself. Chromium reads it as
 * type:name:address, so a colon in the sender's name or type would let them choose the address.
 */
export const downloadUrl = (type: string, name: string, href: string) => `${fileType(type)}:${safeName(name)}:${new URL(href, location.href)}`

/** Lets a file be dragged out of the window as the file itself. */
export function dragOut(file: CardFile, href: string) {
  return (e: DragEvent) => e.dataTransfer.setData('DownloadURL', downloadUrl(file.contentType, file.filename, href))
}

/** How many files something holds, in words. */
export const attachmentCount = (n: number) => tn(n, '{n} attachment', '{n} attachments')

/** Click and Space show a file with `onLook`, where there is one; other keys go to `onKeyDown`. */
export const looking = (onLook: (() => void) | undefined, onKeyDown?: (e: KeyboardEvent<HTMLAnchorElement>) => void) => ({
  onClick: onLook && ((e: MouseEvent) => (e.preventDefault(), onLook())),
  onKeyDown: (e: KeyboardEvent<HTMLAnchorElement>) => (onLook && e.key === ' ' ? (e.preventDefault(), e.stopPropagation(), onLook()) : onKeyDown?.(e)),
})

/** A paperclip and how many files, for a line too short for their cards. */
export function FileCount({ n, className }: { n: number; className: string }) {
  return (
    <span className={className} role="img" aria-label={attachmentCount(n)} title={attachmentCount(n)}>
      <Paperclip size={12} aria-hidden />
      {n}
    </span>
  )
}

/** A file's kind as a short coloured label (PDF, XLSX), or a lock for a password-protected one. */
export function FileKind({ filename, contentType, locked }: { filename: string; contentType: string; locked?: boolean }) {
  const { label, tone } = kindOf(filename, contentType)
  return (
    <span className="file-kind" data-tone={tone} aria-hidden>
      {locked ? <FileLock size={15} /> : label || <FileIcon size={15} />}
    </span>
  )
}

/** A file's name, shortened in the middle so its extension stays. */
export function FileName({ filename, className }: { filename: string; className: string }) {
  const { stem, ext } = nameParts(filename)
  return (
    <span className={className}>
      <span className="file-name-stem">{stem}</span>
      {ext}
    </span>
  )
}

/** What a file's card shows: `picture` small, or else its kind; its name; and below it `meta`, where there is one. */
function FileFace({ file, picture, meta }: { file: CardFile; picture?: string; meta?: string }) {
  // Where there turns out to be no picture, as for a kind the system can't draw, the kind shows instead.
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

/**
 * A file of a message as a card: a picture of it (`preview`, for a file that isn't one) or its kind, its name, and
 * `meta` below. Clicking shows it with `onLook`, and its button saves it; without `onLook` clicking saves it.
 */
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

/**
 * A file added to a draft, a task or an event as a card, with a button to take it out. With `href` it saves the file,
 * or opens it in the browser where it is on the web. While `busy` says what is being done with it (attaching it,
 * putting it in the cloud) the card says so, with a bar running along its foot; `meta` replaces its size.
 */
export function AddedFileCard({ file, href, picture, meta, busy, onRemove, onContextMenu }: { file: CardFile; href?: string; picture?: string; meta?: string; busy?: string; onRemove?: () => void; onContextMenu?: (e: MouseEvent) => void }) {
  const className = busy ? 'file-card arriving' : 'file-card'
  const face = <FileFace file={file} picture={picture} meta={busy ?? meta ?? size(file.size)} />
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
