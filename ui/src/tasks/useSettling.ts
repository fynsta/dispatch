import { useEffect, useMemo, useState } from 'react'
import type { Task } from '../../../server/api/tasks.js'

const SETTLE = 600

/**
 * The tasks as their groups should take them: one just done still counts as open for a moment, so its tick shows where
 * it was before it leaves for Done. `settling` says which those are.
 */
export function useSettling(tasks: Task[]) {
  const [seen, setSeen] = useState(tasks)
  const [settling, setSettling] = useState<ReadonlySet<string>>(new Set())
  if (seen !== tasks) {
    const open = new Set(seen.filter((t) => !t.done).map((t) => t.id))
    const done = tasks.filter((t) => t.done && open.has(t.id)).map((t) => t.id)
    setSeen(tasks)
    if (done.length) setSettling(new Set([...settling, ...done]))
  }
  useEffect(() => {
    if (!settling.size) return
    const timer = setTimeout(() => setSettling(new Set()), SETTLE)
    return () => clearTimeout(timer)
  }, [settling])
  const grouped = useMemo(() => (settling.size ? tasks.map((t) => (settling.has(t.id) ? { ...t, done: null } : t)) : tasks), [tasks, settling])
  return { grouped, settling }
}
