import { useEffect, useMemo, useState } from 'react'
import { useCalled } from '../useCalled'
import { isFeed } from './threadFacts'
import { idsOf, sameMessage, type Thread } from './threads'
import type { Summary } from '../../../server/api/mail.ts'

export type Trashed = { messages: Summary[]; shown: boolean; toggle: () => void }

export function useTrashed(thread: Thread | null, conversation: Summary[] | null): Trashed {
  const [found, setFound] = useState<{ threadId: string; messages: Summary[] } | null>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => void setShown(false),[thread?.id])
  useCalled(
    'POST /api/conversation/trashed',
    thread && conversation && !isFeed(thread) ? [{ accountId: thread.accountId, folder: thread.folder, threadId: thread.latest.threadId, ids: idsOf(conversation) }] : null,
    [thread?.id, conversation?.map((m) => m.id).join()],
    (messages) => setFound({ threadId: thread!.id, messages }),
  )
  const messages = useMemo(
    () => (conversation && found?.threadId === thread?.id ? found!.messages.filter((m) => !conversation.some((held) => sameMessage(held, m))) : []),
    [found, thread?.id, conversation],
  )
  return { messages, shown, toggle: () => setShown((was) => !was) }
}
