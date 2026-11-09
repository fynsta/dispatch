import { FileText, Plus, X } from 'lucide-react'
import { useRef, useState, type DragEvent } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { AllowAccess } from '../settings/Access'
import type { Account } from '../../../server/api/accounts.js'
import type { EventFile } from '../../../server/api/calendar.js'
import { carriesFiles, read } from '../compose/useComposerFiles'
import { providerOf } from '../../../server/mail/providers.ts'

/** Links to an event's files; in the editor (`onRemove`) each has a × to remove it. */
export function FileLinks({ files, onRemove }: { files: EventFile[]; onRemove?: (file: EventFile) => void }) {
  return (
    <ul className="event-files">
      {files.map((f) => (
        <li key={f.url} className="attachment">
          <a className="file" href={f.url} target="_blank" rel="noreferrer" title={f.url}>
            <FileText size={14} /> {f.name}
          </a>
          {onRemove && (
            <button type="button" className="icon small" title={t('Take the file away')} aria-label={t('Take {file} away', { file: f.name })} onClick={() => onRemove(f)}>
              <X size={12} />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** The editor's file state: linked files plus local files added or dropped, uploaded to the account's Drive or OneDrive and linked. `uploading` is true meanwhile. */
export function useEventFiles(account: Account | undefined, files: EventFile[], onChange: (files: EventFile[]) => void) {
  const [uploading, setUploading] = useState<string[]>([])
  const [failed, setFailed] = useState<{ error: string; access: boolean; files: File[] } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const cloud = account ? providerOf(account).cloud : null
  const can = Boolean(cloud)
  // Current list, so files uploaded one after another append to each other's result.
  const latest = useRef(files)
  latest.current = files

  async function add(picked: File[]) {
    if (!can || !picked.length) return
    setFailed(null)
    setUploading((u) => [...u, ...picked.map((f) => f.name)])
    for (const [i, file] of picked.entries()) {
      try {
        const { filename, contentType, content } = await read(file)
        const { link } = await call('POST /api/cloud/upload', { account: account!.id, filename, contentType, content })
        latest.current = [...latest.current, { name: filename, url: link, type: contentType }]
        onChange(latest.current)
      } catch (e) {
        const error = e as Error & { access?: string }
        setFailed({ error: error.message, access: Boolean(error.access), files: picked.slice(i) })
        break
      } finally {
        setUploading((u) => u.filter((name) => name !== file.name))
      }
    }
  }

  const drop = can
    ? {
        onDragOver: (e: DragEvent) => carriesFiles(e) && e.preventDefault(),
        onDrop: (e: DragEvent) => {
          if (!carriesFiles(e)) return
          e.preventDefault()
          add([...e.dataTransfer.files])
        },
      }
    : {}

  const field = (
    <div className="event-files-field">
      {files.length > 0 && <FileLinks files={files} onRemove={(gone) => onChange(files.filter((f) => f !== gone))} />}
      {uploading.map((name) => (
        <p key={name} className="muted small event-file-going">
          <span className="spinner inline" /> {t('Putting {file} in your {cloud}…', { file: name, cloud })}
        </p>
      ))}
      {failed && (
        <div className="note">
          {t('Couldn’t put it in your {cloud}: {error}', { cloud, error: failed.error })}{' '}
          {failed.access && account ? (
            <AllowAccess account={account} permission="uploads" onAllowed={() => add(failed.files)} />
          ) : (
            <button type="button" className="link" onClick={() => add(failed.files)}>
              {t('Try again')}
            </button>
          )}
        </div>
      )}
      {can && (
        <>
          <button type="button" className="link event-file-add" onClick={() => input.current?.click()}>
            <Plus size={13} /> {t('Add a file')}
          </button>
          <input ref={input} type="file" multiple hidden aria-label={t('Files')} onChange={(e) => (add([...(e.target.files ?? [])]), (e.target.value = ''))} />
        </>
      )}
    </div>
  )
  // Without Drive or OneDrive, show the linked files but offer no way to add more.
  return { field, drop, shown: can || files.length > 0, uploading: uploading.length > 0 }
}
