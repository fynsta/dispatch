import { useRef, type DragEvent } from 'react'
import { handOver } from '../api'
import { downloadUrl } from '../components/FileCard'
import { t, tn } from '../i18n'
import { viewedFolder } from '../mail/folders'
import { messageFileName } from '../../../server/text/filenames.ts'
import type { View } from '../mail/view'
import { isFeed } from '../mail/threadFacts'
import { conversationsName, type Thread } from '../mail/threads'
import { useData } from './data'
import { useList } from './listing'
import type { Place } from './useFiling'

export function useMailDrag({
  mayMove,
  takes,
  fileInto,
  besidesMoving,
  labelAs,
}: {
  mayMove: (list: Thread[]) => boolean
  takes: (list: Thread[], place: Place) => boolean
  fileInto: (list: Thread[], place: Place) => void
  besidesMoving: (list: Thread[], place: Place) => { run: () => void } | undefined
  labelAs: (list: Thread[], name: string) => void
}) {
  const { folders } = useData()
  const { threads, pickedWith } = useList()
  const dragged = useRef<Thread[] | null>(null)

  function dragRows(i: number, e: DragEvent<HTMLElement>) {
    const list = pickedWith(threads[i])
    if (list.some(isFeed)) return e.preventDefault()
    dragged.current = list
    e.dataTransfer.setData('text/plain', list.map((t) => t.subject).join('\n'))
    e.dataTransfer.setData('DownloadURL', downloadOf(list))
    e.dataTransfer.effectAllowed = 'copyMove'
    if (list.length < 2) return
    const badge = Object.assign(document.createElement('div'), { className: 'drag-count', textContent: tn(list.length, '{n} conversation', '{n} conversations') })
    document.body.append(badge)
    e.dataTransfer.setDragImage(badge, 12, 12)
    setTimeout(() => badge.remove())
  }

  function placeOf(to: View): Place | null {
    const folder = viewedFolder(folders, to)
    return folder && to.account ? { accountId: to.account, folder } : null
  }

  function takesThreads(to: View, copying: boolean) {
    const list = dragged.current
    if (list && to.label) return list.every((t) => t.accountId === to.account)
    const place = placeOf(to)
    if (!list || !place || !takes(list, place)) return false
    return copying ? Boolean(besidesMoving(list, place)) : mayMove(list)
  }

  function dropThreads(to: View, copying: boolean) {
    const list = dragged.current
    dragged.current = null
    if (list && to.label) return labelAs(list, to.label)
    const place = placeOf(to)
    if (list && place) copying ? besidesMoving(list, place)?.run() : fileInto(list, place)
  }

  return {
    dragRows,
    dragEnd: () => void (dragged.current = null),
    takesThreads,
    dropThreads,
    draggedOne: () => (dragged.current?.length === 1 ? dragged.current[0] : null),
  }
}

function downloadOf(list: Thread[]) {
  const messages = list.flatMap((thread) => thread.messages)
  const eml = messages.length === 1
  const name = conversationsName(list)
  const { url, ready } = handOver(messages, name, { eml })
  ready.catch(() => {})
  return eml ? downloadUrl('message/rfc822', messageFileName(messages[0].subject, 'eml', t), url) : downloadUrl('application/mbox', messageFileName(name, 'mbox', t), url)
}
