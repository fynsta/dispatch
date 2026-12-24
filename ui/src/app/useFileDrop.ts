import { useState, type DragEvent } from 'react'
import { carriesFiles } from '../files'
import { draggingMail, droppedMail, isMailName } from '../mail/mailfiles'
import { isCalendarFile, isContactFile } from '../../../server/mail/filekinds.ts'
import { useScreen } from './screen'
import { t } from '../i18n'
import type { useCalendar } from './useCalendar'
import type { useCompose } from './useCompose'
import type { useMailFiles } from './useMailFiles'
import type { usePeople } from './usePeople'
import { useData } from './data'
import { offNotice } from './sections'
import { sectionOn } from '../../../server/sections.ts'

type Kind = 'calendar' | 'people' | 'mail'

const isKind: Record<Kind, (file: { filename?: string; contentType: string }) => boolean> = {
  calendar: isCalendarFile,
  people: isContactFile,
  mail: ({ filename }) => isMailName(filename ?? ''),
}

const kindOf = (files: { filename?: string; contentType: string }[]) =>
  (Object.keys(isKind) as Kind[]).find((kind) => files.length > 0 && files.every(isKind[kind]))

const kindOfDragged = (data: DataTransfer) => kindOf([...data.items].map((i) => ({ contentType: i.type })))

const kindOfFiles = (files: File[]) => kindOf(files.map((f) => ({ filename: f.name, contentType: f.type })))

export function useFileDrop({
  writingAccount,
  files: { folderShown, importFiles, importIntoChosen },
  composer: { composing, composeWith },
  calendar: { importEventFiles },
  people: { importContactFiles },
}: {
  writingAccount: () => string | undefined
  files: Pick<ReturnType<typeof useMailFiles>, 'folderShown' | 'importFiles' | 'importIntoChosen'>
  composer: Pick<ReturnType<typeof useCompose>, 'composing' | 'composeWith'>
  calendar: Pick<ReturnType<typeof useCalendar>, 'importEventFiles'>
  people: Pick<ReturnType<typeof usePeople>, 'importContactFiles'>
}) {
  const { overlay } = useScreen()
  const { settings, notify } = useData()
  const importers = { calendar: importEventFiles, people: importContactFiles }
  const importerOf = (kind: Kind | undefined) => (kind && kind !== 'mail' && sectionOn(settings, kind) ? importers[kind] : undefined)

  function openFiles(files: File[]) {
    const kind = kindOfFiles(files)
    if (!kind) return notify(t('Open one kind of file at a time.'))
    if (kind === 'mail') return importIntoChosen(files)
    if (!sectionOn(settings, kind)) return notify(offNotice(kind))
    void importers[kind](files)
  }

  const [filesOver, setFilesOver] = useState<'compose' | Kind | null>(null)
  const takesFiles = (e: DragEvent) => carriesFiles(e) && !composing && !overlay && Boolean(sectionOn(settings, 'calendar') || sectionOn(settings, 'people') || writingAccount() || folderShown())
  const dropping = {
    onDragOver: (e: DragEvent) => {
      if (!takesFiles(e)) return
      e.preventDefault()
      const kind = kindOfDragged(e.dataTransfer)
      setFilesOver(kind && importerOf(kind) ? kind : folderShown() && draggingMail(e.dataTransfer) ? 'mail' : 'compose')
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFilesOver(null),
    onDrop: (e: DragEvent) => {
      setFilesOver(null)
      if (!takesFiles(e)) return
      e.preventDefault()
      const dropped = [...e.dataTransfer.files]
      const importDropped = importerOf(kindOfFiles(dropped))
      if (importDropped) return void importDropped(dropped)
      const mail = folderShown() ? droppedMail(e.dataTransfer) : Promise.resolve(null)
      mail.then((found) => {
        if (found) importFiles(found)
        else if (writingAccount()) composeWith(dropped)
      })
    },
  }
  const hints = {
    calendar: () => t('Drop to add to a calendar'),
    people: () => t('Drop to add to your contacts'),
    mail: () => t('Drop to import into {folder}', { folder: folderShown()?.name ?? '' }),
    compose: () => t('Drop to attach to a new message'),
  }
  return { dropHint: filesOver && hints[filesOver](), dropping, openFiles }
}
