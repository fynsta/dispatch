import { useState, type DragEvent } from 'react'
import { carriesFiles } from '../compose/useComposerFiles'
import { draggingMail, droppedMail } from '../mail/mailfiles'
import { useScreen } from './screen'
import type { useCompose } from './useCompose'
import type { useMailFiles } from './useMailFiles'

/**
 * Files dragged over the window: dropping starts a message with them, or imports them when they are mail files (into
 * the folder shown). `filesOver` says which, for the overlay across the window.
 */
export function useFileDrop({
  writingAccount,
  files: { importFolder, importFiles },
  composer: { composing, composeWith },
}: {
  writingAccount: () => string | undefined
  files: Pick<ReturnType<typeof useMailFiles>, 'importFolder' | 'importFiles'>
  composer: Pick<ReturnType<typeof useCompose>, 'composing' | 'composeWith'>
}) {
  const { overlay } = useScreen()
  const [filesOver, setFilesOver] = useState<'compose' | 'import' | null>(null)
  const takesFiles = (e: DragEvent) => carriesFiles(e) && !composing && !overlay && Boolean(writingAccount() || importFolder())
  const dropping = {
    onDragOver: (e: DragEvent) => {
      if (!takesFiles(e)) return
      e.preventDefault()
      setFilesOver(importFolder() && draggingMail(e.dataTransfer) ? 'import' : 'compose')
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFilesOver(null),
    onDrop: (e: DragEvent) => {
      setFilesOver(null)
      if (!takesFiles(e)) return
      e.preventDefault()
      const dropped = [...e.dataTransfer.files]
      const mail = importFolder() ? droppedMail(e.dataTransfer) : Promise.resolve(null)
      mail.then((found) => {
        if (found) importFiles(found)
        else if (writingAccount()) composeWith(dropped)
      })
    },
  }
  return { filesOver, dropping }
}
