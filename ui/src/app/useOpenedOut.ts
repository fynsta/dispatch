import { useEffect, useState } from 'react'
import { call } from '../api'
import type { Thread } from '../mail/threads'
import { idsOf, oldestFirst } from './shared'
import type { Summary } from '../../../server/api/mail.js'

/**
 * Conversations expanded in the list to show their messages (Settings → Appearance → Conversations in the list). The
 * selected one is expanded by default until ← folds it; → expands others. An expanded conversation is fetched whole,
 * including replies in Sent and the like. Only conversations for which `many` is true expand.
 */
export function useOpenedOut({ on, threads, selected, many }: { on: boolean; threads: Thread[]; selected: Thread | undefined; many: (thread: Thread) => boolean }) {
  // Conversation ID -> open state set by → and ←, overriding the default.
  const [toggled, setToggled] = useState(new Map<string, boolean>())
  // Full messages keyed by conversation ID and newest message ID, so a conversation with a new message is fetched again.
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
    /** Messages of an expanded conversation, oldest first: all once fetched, until then the ones in the list. */
    messagesOf: (thread: Thread) => whole.get(keyOf(thread)) ?? thread.messages,
    /** → expands a conversation, ← folds it. */
    toggle: (thread: Thread, open: boolean) => setToggled((was) => new Map(was).set(thread.id, open)),
  }
}
