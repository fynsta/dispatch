import { useState, type DragEvent } from 'react'
import { carriesFiles } from '../files'
import { draggingMail, droppedMail } from '../mail/mailfiles'
import { isCalendarFile } from '../../../server/mail/filekinds.ts'
import { useScreen } from './screen'
import { t } from '../i18n'
import type { useCalendar } from './useCalendar'
import type { useCompose } from './useCompose'
import type { useMailFiles } from './useMailFiles'

const draggingCalendarFiles = (data: DataTransfer) => [...data.items].every((i) => i.kind === 'file' && isCalendarFile({ contentType: i.type }))

const allCalendarFiles = (files: File[]) => files.length > 0 && files.every((f) => isCalendarFile({ filename: f.name, contentType: f.type }))

export function useFileDrop({
  writingAccount,
  files: { folderShown, importFiles },
  composer: { composing, composeWith },
  calendar: { calendarOn, importEventFiles },
}: {
  writingAccount: () => string | undefined
  files: Pick<ReturnType<typeof useMailFiles>, 'folderShown' | 'importFiles'>
  composer: Pick<ReturnType<typeof useCompose>, 'composing' | 'composeWith'>
  calendar: Pick<ReturnType<typeof useCalendar>, 'calendarOn' | 'importEventFiles'>
}) {
  const { overlay } = useScreen()
  const [filesOver, setFilesOver] = useState<'compose' | 'import' | 'events' | null>(null)
  const takesFiles = (e: DragEvent) => carriesFiles(e) && !composing && !overlay && Boolean(calendarOn || writingAccount() || folderShown())
  const dropping = {
    onDragOver: (e: DragEvent) => {
      if (!takesFiles(e)) return
      e.preventDefault()
      setFilesOver(calendarOn && draggingCalendarFiles(e.dataTransfer) ? 'events' : folderShown() && draggingMail(e.dataTransfer) ? 'import' : 'compose')
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFilesOver(null),
    onDrop: (e: DragEvent) => {
      setFilesOver(null)
      if (!takesFiles(e)) return
      e.preventDefault()
      const dropped = [...e.dataTransfer.files]
      if (calendarOn && allCalendarFiles(dropped)) return void importEventFiles(dropped)
      const mail = folderShown() ? droppedMail(e.dataTransfer) : Promise.resolve(null)
      mail.then((found) => {
        if (found) importFiles(found)
        else if (writingAccount()) composeWith(dropped)
      })
    },
  }
  const hints = {
    events: () => t('Drop to add to a calendar'),
    import: () => t('Drop to import into {folder}', { folder: folderShown()?.name ?? '' }),
    compose: () => t('Drop to attach to a new message'),
  }
  return { dropHint: filesOver && hints[filesOver](), dropping }
}
