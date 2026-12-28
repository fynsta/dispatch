import { call, itemOf } from '../api'
import type { MenuPlace, useContextMenu } from '../components/ContextMenu'
import { t, tn } from '../i18n'
import type { FileEntry } from '../list/entries'
import { failed } from '../toast'
import type { Resaved, Summary } from '../../../server/api/mail.ts'
import { useData } from './data'
import { useList } from './listing'
import type { useMailFiles } from './useMailFiles'
import { useUndoably } from './useUndoably'

export function useLargeFiles({ showListedFile, openAlone, openMenuAt }: {
  showListedFile: ReturnType<typeof useMailFiles>['showListedFile']
  openAlone: (message: Summary) => void
  openMenuAt: ReturnType<typeof useContextMenu>['openAt']
}) {
  const { notify, k } = useData()
  const { hideFiles, showFiles, filesWith, checked, setChecked, select } = useList()
  const sendUndoably = useUndoably()

  const openMessage = ({ message }: FileEntry) => openAlone(message)
  const open = (entry: FileEntry) => showListedFile(entry.message, entry.at).then((shown) => shown || openMessage(entry), failed(notify))

  async function deleteEach(messages: FileEntry[][]) {
    const deleted: { files: FileEntry[]; resaved: Resaved }[] = []
    let refused: Error | undefined
    for (const files of messages) {
      try {
        deleted.push({ files, resaved: await call('POST /api/files/delete', { item: itemOf(files[0].message), files: files.map((f) => f.at) }) })
      } catch (error) {
        refused ??= error as Error
        showFiles(files)
      }
    }
    if (refused && !deleted.length) throw refused
    if (refused) notify(refused.message)
    return deleted
  }

  function remove(files: FileEntry[]) {
    hideFiles(files)
    const request = deleteEach([...Map.groupBy(files, (f) => f.message.id).values()])
    void sendUndoably(request, tn(files.length, 'File deleted. Clear Trash to free its space.', '{n} files deleted. Clear Trash to free their space.'), async () => {
      const deleted = await request
      await Promise.all(deleted.map(({ files, resaved }) => call('POST /api/files/undelete', resaved).then(() => showFiles(files))))
    })
  }

  function openMenu(entry: FileEntry, at: MenuPlace) {
    if (!checked.has(entry.id)) {
      setChecked(new Set())
      select(entry.id)
    }
    const files = filesWith(entry)
    openMenuAt(at, [
      ...(files.length === 1
        ? [
            { id: 'file-open', label: t('Open'), group: 'open', keys: k('open'), run: () => void open(entry) },
            { id: 'file-message', label: t('Open the conversation'), group: 'open', run: () => openMessage(entry) },
          ]
        : []),
      { id: 'file-delete', label: t('Delete'), group: 'bad', keys: k('delete'), danger: true, run: () => remove(files) },
    ])
  }

  return { open, openMessage, remove, openMenu }
}
