import { useRef, type DragEvent } from 'react'
import { handOver } from '../api'
import { tn, t } from '../i18n'
import { folderName, mayIn } from '../mail/folders'
import { fileName } from '../mail/mailfiles'
import type { View } from '../mail/Sidebar'
import { isFeed } from '../mail/threadFacts'
import type { Thread } from '../mail/threads'
import { useData } from './data'
import { useList } from './listing'
import type { Destination } from './useTriage'

/**
 * Dragging conversations from the list: onto a sidebar folder, which moves them there (like V), or out to the Finder,
 * which saves them as files. `move` moves them as triage does.
 */
export function useMailDrag({ mayMove, move }: { mayMove: (list: Thread[]) => boolean; move: (list: Thread[], to: Destination, done: string) => void }) {
  const { folders } = useData()
  const { threads, checked } = useList()
  const dragged = useRef<Thread[] | null>(null)

  /**
   * Starts dragging a row: all selected rows if it is one of them, else just it; feed items can't be dragged. Dropped
   * on a Finder folder or the desktop, a single-message conversation is saved as .eml, otherwise as mbox.
   */
  function dragRows(i: number, e: DragEvent<HTMLElement>) {
    const row = threads[i]
    const list = checked.has(row.id) ? threads.filter((t) => checked.has(t.id)) : [row]
    if (list.some(isFeed)) return e.preventDefault()
    dragged.current = list
    e.dataTransfer.setData('text/plain', list.map((t) => t.subject).join('\n'))
    e.dataTransfer.setData('DownloadURL', downloadOf(list))
    e.dataTransfer.effectAllowed = 'copyMove'
    if (list.length < 2) return
    // Several rows are dragged as a count badge instead of the row under the pointer.
    const badge = Object.assign(document.createElement('div'), { className: 'drag-count', textContent: tn(list.length, '{n} conversation', '{n} conversations') })
    document.body.append(badge)
    e.dataTransfer.setDragImage(badge, 12, 12)
    setTimeout(() => badge.remove())
  }

  const folderAt = (to: View) => (folders[to.account ?? ''] ?? []).find((f) => (to.folder ? f.path === to.folder : f.role === 'inbox'))
  /** Whether the dragged conversations can be dropped into this folder: same account, not already there, and not Drafts, Starred or Snoozed. */
  function takesThreads(to: View) {
    const list = dragged.current
    const folder = folderAt(to)
    if (!list || !folder || folder.role === 'drafts' || folder.role === 'starred' || folder.role === 'snoozed' || !mayIn(folder, 'insert')) return false
    return mayMove(list) && list.every((t) => t.accountId === to.account && t.folder !== folder.path)
  }

  function dropThreads(to: View) {
    const list = dragged.current
    const folder = folderAt(to)
    dragged.current = null
    if (list && folder) move(list, { path: folder.path }, tn(list.length, 'Moved to {folder}', '{n} moved to {folder}', { folder: folderName(folder) }))
  }

  return {
    dragRows,
    dragEnd: () => void (dragged.current = null),
    takesThreads,
    dropThreads,
    /** The dragged conversation when exactly one is dragged, for making a task from it. */
    draggedOne: () => (dragged.current?.length === 1 ? dragged.current[0] : null),
  }
}

/** What the Finder saves of conversations dropped there, as the browser takes it: "type:name:address". */
function downloadOf(list: Thread[]) {
  const messages = list.flatMap((t) => t.messages)
  const eml = messages.length === 1
  const name = list.length === 1 ? list[0].subject || t('(no subject)') : t('{n} conversations', { n: list.length })
  // Registered with the server when the drag starts, well before the Finder requests the file on drop.
  const { url, ready } = handOver(messages, name, { eml })
  ready.catch(() => {})
  return eml ? `message/rfc822:${fileName(messages[0].subject, 'eml')}:${url}` : `application/mbox:${fileName(name, 'mbox')}:${url}`
}
