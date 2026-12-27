import { call, itemOf } from '../api'
import { t, tn } from '../i18n'
import { isFeed, type ThreadFacts } from '../mail/threadFacts'
import { many, type Thread } from '../mail/threads'
import type { Answer } from '../../../server/api/routes.ts'
import { displayName } from '../../../server/text/addresses.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { useData } from './data'
import { usePages } from './usePages'
import type { AsksFirst, Move } from './useTriage'

type Result = { thread: Thread; sender: string; how: Answer<'POST /api/unsubscribe'>['how'] | 'failed'; url?: string; error?: string }

const UNSUBSCRIBED = {
  page: { andDone: phrase('Opened {sender}’s unsubscribe page, marked done'), alone: phrase('Opened {sender}’s unsubscribe page') },
  mail: { andDone: phrase('Unsubscribed from {sender} by mail, marked done'), alone: phrase('Unsubscribed from {sender} by mail') },
  'one-click': { andDone: phrase('Unsubscribed from {sender}, marked done'), alone: phrase('Unsubscribed from {sender}') },
}

const allDone = (n: number, left: number) =>
  left
    ? tn(n, 'Unsubscribed from {n} and marked it done; {left} could not be unsubscribed from', 'Unsubscribed from {n} and marked them done; {left} could not be unsubscribed from', { left })
    : tn(n, 'Unsubscribed from {n} and marked it done', 'Unsubscribed from {n} and marked them done')

const someDone = (n: number, done: number, left: number) =>
  left
    ? t('Unsubscribed from {n} and marked {done} of them done; {left} could not be unsubscribed from', { n, done, left })
    : t('Unsubscribed from {n} and marked {done} of them done', { n, done })

export function useUnsubscribing({ facts, asksFirst, move, unfollow }: { facts: ThreadFacts; asksFirst: AsksFirst; move: Move; unfollow: (ids: string[]) => void }) {
  const { notify, bodies, isOwn } = useData()
  const { openPage } = usePages()

  function messageOffering(thread: Thread) {
    const theirs = thread.fromOthers(isOwn)
    return theirs.findLast((m) => (bodies.ready(m)?.unsubscribe ?? 'none') !== 'none') ?? theirs.at(-1) ?? thread.latest
  }

  const unsubscribesInOneClick = (thread: Thread) => bodies.ready(messageOffering(thread))?.unsubscribe === 'one-click'

  async function unsubscribeFrom(thread: Thread): Promise<Result> {
    const m = messageOffering(thread)
    const sender = displayName(m.from)
    try {
      return { thread, sender, ...(await call('POST /api/unsubscribe', itemOf(m))) }
    } catch (e) {
      return { thread, sender, how: 'failed', error: (e as Error).message }
    }
  }

  function unsubscribeFromAll(list: Thread[]) {
    notify(t('Unsubscribing…'), false, 15 * SECOND_MS)
    return Promise.all(list.map(unsubscribeFrom))
  }

  function finishOne({ thread, sender, how, error = '' }: Result) {
    if (how === 'failed') return notify(t('Couldn’t unsubscribe: {error}', { error }), false, 6 * SECOND_MS)
    if (how === 'none') return notify(t('{sender} offers no way to unsubscribe', { sender }), false, 6 * SECOND_MS)
    const { andDone, alone } = UNSUBSCRIBED[how]
    return facts.hasDoneFolder(thread) ? move([thread], 'archive', t(andDone, { sender })) : notify(t(alone, { sender }))
  }

  function finishSeveral(results: Result[]) {
    const unsubscribed = results.filter((r) => r.how !== 'none' && r.how !== 'failed').map((r) => r.thread)
    const n = unsubscribed.length
    const left = results.length - n
    if (!n) return notify(t('None of the {n} could be unsubscribed from', { n: left }), false, 6 * SECOND_MS)
    const done = unsubscribed.filter(facts.hasDoneFolder)
    if (!done.length) return notify(left ? t('Unsubscribed from {n}; {left} could not be unsubscribed from', { n, left }) : t('Unsubscribed from {n}', { n }))
    return move(done, 'archive', done.length < n ? someDone(n, done.length, left) : allDone(n, left))
  }

  async function unsubscribe(list: Thread[]) {
    if (!list.length) return
    if (list.some(isFeed)) return unfollow([...new Set(list.filter(isFeed).map((t) => t.latest.feed).filter((id): id is string => Boolean(id)))])
    if (asksFirst(list, tn(list.length, 'Unsubscribe from {n} conversation?', 'Unsubscribe from {n} conversations?', { n: many(list) }), t('Unsubscribe'), () => unsubscribe(list))) return
    const results = await unsubscribeFromAll(list)
    for (const { how, url } of results) if (how === 'page' && url) openPage(url, false)
    return results.length > 1 ? finishSeveral(results) : finishOne(results[0])
  }

  return { unsubscribe, unsubscribesInOneClick, unsubscribeFromAll }
}
