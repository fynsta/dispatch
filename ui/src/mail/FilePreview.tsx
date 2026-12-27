import { size } from '../../../server/text/sizes.ts'
import { FileKind, FileName } from '../components/FileCard'
import { locale, t } from '../i18n'
import type { FileEntry } from '../list/entries'
import { fullDate } from '../times'
import { displayName } from '../../../server/text/addresses.ts'
import { subjectOf } from './threads'

type Props = { entry: FileEntry; open: (entry: FileEntry) => unknown; openMessage: (entry: FileEntry) => void }

export function FilePreview({ entry, open, openMessage }: Props) {
  const { file, message } = entry
  return (
    <div className="file-preview">
      <FileKind filename={file.name} contentType={file.type} />
      <FileName filename={file.name} className="file-preview-name" />
      <span className="muted">{size(file.size, { t, locale })}</span>
      <span className="muted small">{[displayName(message.from), subjectOf(message.subject), fullDate(message.date)].join(' · ')}</span>
      <div className="file-preview-actions">
        <button className="primary" onClick={() => open(entry)}>{t('Open')}</button>
        <button className="ghost" onClick={() => openMessage(entry)}>{t('Open the conversation')}</button>
      </div>
    </div>
  )
}
