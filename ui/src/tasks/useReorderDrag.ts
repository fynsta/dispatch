import { useState, type DragEvent } from 'react'
import { reordered, type TaskMode } from './tasks'
import type { Task } from '../../../server/api/tasks.js'

/**
 * Dragging a task to another place among those of its group (`key`), as `order` then saves: `row` gives where the one
 * dragged would land over a task, and the handlers of what starts the drag (`grip`) and what takes it (`target`).
 */
export function useReorderDrag(order: (ids: string[]) => void) {
  const [dragging, setDragging] = useState<{ id: string; group: string; over: string | null } | null>(null)

  function row(group: { key: string; tasks: Task[] }, task: Task, mode: TaskMode) {
    const into = dragging && dragging.group === group.key && dragging.id !== task.id ? reordered(group.tasks, dragging.id, { to: task.id }, mode) : null
    const [from, at] = [group.tasks.findIndex((t) => t.id === dragging?.id), group.tasks.indexOf(task)]
    return {
      over: dragging?.over === task.id && into ? (from > at ? ('above' as const) : ('below' as const)) : undefined,
      dragged: dragging?.id === task.id,
      grip: {
        draggable: true,
        onDragStart: (e: DragEvent) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', task.title)
          setDragging({ id: task.id, group: group.key, over: null })
        },
        onDragEnd: () => setDragging(null),
      },
      target: {
        onDragOver: (e: DragEvent) => {
          if (!into) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          if (dragging?.over !== task.id) setDragging((d) => d && { ...d, over: task.id })
        },
        onDragLeave: () => setDragging((d) => (d?.over === task.id ? { ...d, over: null } : d)),
        onDrop: (e: DragEvent) => {
          e.preventDefault()
          if (into) order(into)
          setDragging(null)
        },
      },
    }
  }

  return { dragging, row }
}
