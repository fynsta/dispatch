import { call } from '../api'
import { named } from '../components/Palette'
import { t, tn } from '../i18n'
import { feedsCannot, type ThreadFacts } from '../mail/threadFacts'
import { many, type Thread } from '../mail/threads'
import type { MailingList, MutedList } from '../../../server/api/mail.ts'
import { useData } from './data'
import { useList } from './listing'
import type { AsksFirst, Move } from './useTriage'
import { useUndoably } from './useUndoably'

export function useMuting({ facts, asksFirst, move }: { facts: ThreadFacts; asksFirst: AsksFirst; move: Move }) {
  const sendUndoably = useUndoably()
  const { notify, bodies, refreshMuted } = useData()
  const { latest, setChecked } = useList()
  const { isShared, isMuted, isListMuted } = facts

  const mutingThreads = (list: Thread[]) => ({
    mute: () => call('POST /api/mute', { threads: list.map((t) => ({ ...t.conversation(), subject: t.subject })) }).finally(refreshMuted),
    unmute: () => call('POST /api/unmute', { threads: list.map((t) => t.conversation()) }).finally(refreshMuted),
  })

  function mutingList(list: Thread[], { id, name }: MailingList) {
    const listed: MutedList = { accountId: list[0].accountId, id, name }
    return {
      mute: () =>
        call('POST /api/mute-list', { list: listed, threads: list.map((t) => t.conversation()) })
          .then((r) => (latest.current.refresh(), r))
          .finally(refreshMuted),
      unmute: () => call('POST /api/unmute-list', { list: listed }).finally(refreshMuted),
    }
  }

  const mutingOf = (list: Thread[], mailingList?: MailingList) => (mailingList ? mutingList(list, mailingList) : mutingThreads(list))

  function toggleMute(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be muted.'), notify)) return
    if (isShared(list)) return notify(t('Mail others share with you can’t be muted.'))
    if (!list.every(isMuted)) return move(list, { mute: true }, tn(list.length, 'Muted and marked done', '{n} muted and marked done'))
    if (asksFirst(list, tn(list.length, 'Unmute {n} conversation?', 'Unmute {n} conversations?', { n: many(list) }), t('Unmute'), () => toggleMute(list))) return
    setChecked(new Set())
    const { mute, unmute } = mutingThreads(list)
    sendUndoably(unmute(), tn(list.length, 'Unmuted', '{n} unmuted'), mute)
  }

  const mailingListOf = (thread: Thread) => thread.newestWith((m) => bodies.ready(m)?.list)

  function toggleMuteList(thread: Thread) {
    const list = mailingListOf(thread)
    if (!list) return notify(t('This conversation didn’t come through a mailing list.'))
    if (isShared([thread])) return notify(t('Mail others share with you can’t be muted.'))
    if (!isListMuted(thread.accountId, list)) return move([thread], { mute: true, list }, t('Muted {list} and marked its mail done', { list: list.name }))
    const { mute, unmute } = mutingList([thread], list)
    sendUndoably(unmute(), t('Unmuted {list}', { list: list.name }), mute)
  }

  const muteListLabel = (thread: Thread) => {
    const list = mailingListOf(thread)
    return list && isListMuted(thread.accountId, list) ? named('Unmute {list}', { list: list.name }) : named('Mute the list {list}', { list: list?.name ?? '' })
  }

  return { mutingOf, toggleMute, mailingListOf, toggleMuteList, muteListLabel }
}
