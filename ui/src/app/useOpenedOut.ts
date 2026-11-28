import { useEffect, useState } from 'react'
import { useData } from './data'
import { withListed } from '../mail/conversations'
import type { Thread } from '../mail/threads'

export function useOpenedOut({ on, threads, selected, many }: { on: boolean; threads: Thread[]; selected: Thread | undefined; many: (thread: Thread) => boolean }) {
  const { conversations } = useData()
  const [toggled, setToggled] = useState(new Map<string, boolean>())
  const [, setArrived] = useState(0)

  const isOpen = (thread: Thread) => on && many(thread) && (toggled.get(thread.id) ?? thread === selected)
  const opened = threads.filter(isOpen)

  useEffect(() => {
    let live = true
    for (const thread of opened) if (!conversations.ready(thread)) conversations.get(thread).then(() => live && setArrived((n) => n + 1))
    return () => void (live = false)
  }, [opened.map((t) => `${t.id} ${t.latest.id}`).join('\n')])

  return {
    isOpen,
    messagesOf: (thread: Thread) => withListed(thread, conversations.ready(thread) ?? []),
    onToggle: (thread: Thread, open: boolean) => setToggled((was) => new Map(was).set(thread.id, open)),
  }
}
