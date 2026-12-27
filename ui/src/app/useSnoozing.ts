import { call } from '../api'
import { t, tn } from '../i18n'
import { feedsCannot, type ThreadFacts } from '../mail/threadFacts'
import type { Thread } from '../mail/threads'
import { describe, snoozeChoices } from '../times'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import type { AsksToMove, Move } from './useTriage'
import { useUndoably } from './useUndoably'
import { useView } from './view'

export function useSnoozing({ facts, asksToMove, move }: { facts: ThreadFacts; asksToMove: AsksToMove; move: Move }) {
  const { notify, scheduled } = useData()
  const { setOverlay } = useScreen()
  const { viewRole } = useView()
  const sendUndoably = useUndoably()
  const { settled, setChecked } = useList()
  const { goesForGood, isShared, snoozesHere } = facts

  const snoozeRequest = (list: Thread[], at: Date) => call('POST /api/snooze', { threads: list.map((t) => t.conversation()), at: at.toISOString() })

  function snooze(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be snoozed.'), notify)) return
    if (list.some(goesForGood)) return notify(t('Mail in Spam or Trash isn’t snoozed.'))
    if (isShared(list) && !snoozesHere(list)) return notify(t('Pick mail of one kind to snooze: yours, or what others read too.'))
    const pick = (at: Date) => {
      const time = describe(at, new Date(), { inSentence: true })
      const done = snoozesHere(list) ? tn(list.length, 'Snoozed for you until {time}', '{n} snoozed for you until {time}', { time }) : tn(list.length, 'Snoozed until {time}', '{n} snoozed until {time}', { time })
      if (viewRole !== 'snoozed') return move(list, { until: at }, done)
      if (asksToMove(list, { until: at }, () => pick(at))) return
      setChecked(new Set())
      const wokeAt = Map.groupBy(list, (thread) => snoozeJobOf(thread)?.at)
      const request = snoozeRequest(list, at)
      if (wokeAt.has(undefined)) return void settled(request).then((sent) => sent && notify(done))
      sendUndoably(request, done, () => Promise.all([...wokeAt].map(([was, threads]) => snoozeRequest(threads, new Date(was as string)))))
    }
    setOverlay({ name: 'when', title: t('Snooze until'), choices: snoozeChoices(), onPick: pick })
  }

  function snoozeJobOf(thread: Thread) {
    const inThread = (m: { uid?: number | null; messageId: string | null }) => thread.messages.some((s) => s.uid === m.uid || (m.messageId && s.messageId === m.messageId))
    return scheduled.snoozed.find((j) => j.accountId === thread.accountId && j.folder === thread.folder && j.messages.some(inThread))
  }

  function wakeOf(thread: Thread) {
    const job = snoozeJobOf(thread)
    return job && describe(new Date(job.at))
  }

  return { snoozeRequest, snooze, wakeOf }
}
