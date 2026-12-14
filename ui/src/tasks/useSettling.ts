import { useEffect, useMemo, useState } from 'react'
import type { Task } from '../../../server/api/tasks.ts'

const SETTLE = 600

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
  const grouped = useMemo(() => (settling.size ? tasks.map((t) => (settling.has(t.id) ? t.with({ done: null }) : t)) : tasks), [tasks, settling])
  return { grouped, settling }
}
