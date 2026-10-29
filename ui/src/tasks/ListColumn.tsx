import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { Account, Task, TaskList } from '../api'
import { t } from '../i18n'
import { listColor, listName, topLevel } from './tasks'

/**
 * Lists' column in Tasks' Lists, as the sidebar's folders are: All, then each list with its open tasks' count, to show it
 * alone. A double-click renames a list on this Mac where it is, a right-click shows its menu, and tasks dropped on a list
 * move there.
 */
export function ListColumn({
  lists,
  accounts,
  tasks,
  focus,
  dragged,
  onFocus,
  onMenu,
  onRename,
  onDrop,
  onNewList,
}: {
  lists: TaskList[]
  accounts: Account[]
  tasks: Task[]
  focus: string | null
  /** The tasks being dragged, which a list they aren't in takes. */
  dragged: Task[] | null
  onFocus: (id: string | null) => void
  onMenu: (list: TaskList, x: number, y: number) => void
  onRename: (list: TaskList, name: string) => void
  onDrop: (list: TaskList) => void
  onNewList: () => void
}) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const shown = lists.filter((l) => !l.hidden)
  const open = topLevel(tasks).filter((task) => !task.done)
  const takes = (list: TaskList) => Boolean(dragged?.length && list.writable && dragged.some((task) => task.list !== list.id && !task.parent))

  return (
    <nav className="task-lists" aria-label={t('Lists')}>
      <button className="task-lists-item" aria-current={focus === null || undefined} onClick={() => onFocus(null)}>
        <span className="task-lists-name">{t('All lists')}</span>
        <span className="task-lists-count">{open.length || ''}</span>
      </button>
      {shown.map((list) => {
        const name = listName(list, accounts)
        const count = open.filter((task) => task.list === list.id).length
        return renaming === list.id ? (
          <form
            key={list.id}
            className="task-lists-item"
            onSubmit={(e) => {
              e.preventDefault()
              const to = (new FormData(e.currentTarget).get('name') as string).trim()
              if (to && to !== list.name) onRename(list, to)
              setRenaming(null)
            }}
          >
            <span className="task-lists-dot" style={{ background: listColor(list, accounts) }} />
            <input
              name="name"
              className="task-lists-rename"
              aria-label={t('New name for {list}…', { list: name })}
              defaultValue={list.name}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => e.currentTarget.form?.requestSubmit()}
              onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), setRenaming(null))}
            />
          </form>
        ) : (
          <button
            key={list.id}
            className="task-lists-item"
            aria-current={focus === list.id || undefined}
            data-over={(over === list.id && takes(list)) || undefined}
            title={name}
            onClick={() => onFocus(list.id)}
            onDoubleClick={() => list.source === 'local' && setRenaming(list.id)}
            onContextMenu={(e) => (e.preventDefault(), onMenu(list, e.clientX, e.clientY))}
            onDragOver={(e) => takes(list) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'move'), setOver(list.id))}
            onDragLeave={() => setOver((o) => (o === list.id ? null : o))}
            onDrop={(e) => (e.preventDefault(), setOver(null), takes(list) && onDrop(list))}
          >
            <span className="task-lists-dot" style={{ background: listColor(list, accounts) }} />
            <span className="task-lists-name">{name}</span>
            <span className="task-lists-count">{count || ''}</span>
          </button>
        )
      })}
      <button className="task-lists-item task-lists-new" onClick={onNewList}>
        <Plus size={14} />
        <span className="task-lists-name">{t('New list')}</span>
      </button>
    </nav>
  )
}
