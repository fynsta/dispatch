import { useEffect, useState } from 'react'
import { useData } from './data'
import { withOwn } from '../mail/conversations'
import type { Thread } from '../mail/threads'

/**
 * Conversations expanded in the list to show their messages (Settings → Appearance → Conversations in the list). The
 * selected one is expanded by default until ← folds it; → expands others. An expanded conversation is fetched whole,
 * including replies in Sent and the like. Only conversations for which `many` is true expand.
 */
export function useOpenedOut({ on, threads, selected, many }: { on: boolean; threads: Thread[]; selected: Thread | undefined; many: (thread: Thread) => boolean }) {
  const { conversations } = useData()
  // Conversation ID -> open state set by → and ←, overriding the default.
  const [toggled, setToggled] = useState(new Map<string, boolean>())
  // Bumped as an expanded conversation arrives, so its messages show.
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
    /** Messages of an expanded conversation, oldest first: all once fetched, until then the ones in the list. */
    messagesOf: (thread: Thread) => withOwn(thread, conversations.ready(thread) ?? []),
    /** → expands a conversation, ← folds it. */
    toggle: (thread: Thread, open: boolean) => setToggled((was) => new Map(was).set(thread.id, open)),
  }
}
