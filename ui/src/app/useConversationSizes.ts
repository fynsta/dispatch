import { useState } from 'react'
import { call } from '../api'
import { idsOf, sizeKey, type Thread } from '../mail/threads'
import { isFeed } from '../mail/threadFacts'
import { useAsked } from '../useCalled'

const SIZED = 200

export function useConversationSizes(threads: Thread[]) {
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [asked, askSizes] = useState(0)
  const sized = threads.slice(0, SIZED).filter((t) => !isFeed(t))
  useAsked(
    sized.length ? () => call('POST /api/sizes', { conversations: sized.map((t) => ({ key: sizeKey(t), accountId: t.accountId, folder: t.folder, threadId: t.latest.threadId, ids: idsOf(t.messages) })) }) : null,
    [threads, asked],
    (r) => setSizes(r.sizes),
    { delay: 200 },
  )
  return { sizes, askSizes }
}
