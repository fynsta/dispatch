import { useEffect, useState } from 'react'
import { call, type Summary } from '../api'
import type { Thread } from '../mail/threads'
import { idsOf, oldestFirst } from './shared'

/**
 * Conversations in the list opened out to their messages, as Settings → Appearance → Conversations in the list has them
 * with their messages, as Outlook does: the one selected by itself, until ← folds it, and others → opens. Each opened out
 * is looked up whole, with its answers in Sent and the like, as the reader looks it up. Only those of more than one
 * message, as `many` says, open out.
 */
export function useOpenedOut({ on, threads, selected, many }: { on: boolean; threads: Thread[]; selected: Thread | undefined; many: (thread: Thread) => boolean }) {
  // What → and ← changed from the default, by conversation.
  const [toggled, setToggled] = useState(new Map<string, boolean>())
  // Each conversation's messages, by its ID and newest message, so one that has a new message is looked up again.
  const [whole, setWhole] = useState(new Map<string, Summary[]>())
  const keyOf = (thread: Thread) => `${thread.id} ${thread.latest.id}`

  const isOpen = (thread: Thread) => on && many(thread) && (toggled.get(thread.id) ?? thread === selected)
  const opened = threads.filter(isOpen)

  useEffect(() => {
    for (const thread of opened) {
      const key = keyOf(thread)
      if (whole.has(key)) continue
      setWhole((all) => new Map(all).set(key, thread.messages))
      call('POST /api/conversation', { accountId: thread.accountId, folder: thread.folder, threadId: thread.latest.threadId, ids: idsOf(thread.messages) })
        .then((list) => {
          const missing = thread.messages.filter((m) => !list.some((c) => c.id === m.id || (m.messageId && c.messageId === m.messageId)))
          setWhole((all) => new Map(all).set(key, [...list, ...missing].sort(oldestFirst)))
        })
        .catch(() => {})
    }
  }, [opened.map(keyOf).join('\n')])

  return {
    isOpen,
    /** The messages of a conversation opened out, oldest first: all of them once looked up, until then those listed. */
    messagesOf: (thread: Thread) => whole.get(keyOf(thread)) ?? thread.messages,
    /** → opens a conversation out, ← folds it. */
    toggle: (thread: Thread, open: boolean) => setToggled((was) => new Map(was).set(thread.id, open)),
  }
}
