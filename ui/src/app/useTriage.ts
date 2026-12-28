import { useRef } from 'react'
import { call, itemOf, type ServerError } from '../api'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { feedsCannot, isFeed, threadFacts, type Destination, type ThreadFacts } from '../mail/threadFacts'
import { many, type Thread } from '../mail/threads'
import { listedId, newestFirst } from '../../../server/mail/listed.ts'
import { useContextMenu, type MenuPlace } from '../components/ContextMenu'
import { describe, snoozeChoices } from '../times'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { Undo } from './screen'
import { mailIn, useFiling } from './useFiling'
import { useLabels } from './useLabels'
import { useMailDrag } from './useMailDrag'
import { useMarking } from './useMarking'
import { usePages } from './usePages'
import { useUndoably } from './useUndoably'
import { useUnsubscribing } from './useUnsubscribing'
import type { Answer } from '../../../server/api/routes.ts'
import type { MailingList, Moves, MutedList, Summary } from '../../../server/api/mail.ts'
import { onConversations, type ConversationActionId } from './actions'

export type AsksFirst = (list: Thread[], title: string, confirm: string, run: () => void) => boolean
export type Move = (list: Thread[], to: Destination, done: string, undoneBy?: (undo: Undo) => void) => Promise<unknown>

const isSnooze = (to: Destination): to is { until: Date } => typeof to === 'object' && 'until' in to
const isMute = (to: Destination): to is { mute: true; list?: MailingList } => typeof to === 'object' && 'mute' in to

function moveQuestion(list: Thread[], to: Destination, placeNameFor: ThreadFacts['placeNameFor']): [string, string] {
  const n = many(list)
  const count = list.length
  if (isSnooze(to)) return [tn(count, 'Snooze {n} conversation until {time}?', 'Snooze {n} conversations until {time}?', { n, time: describe(to.until, new Date(), { inSentence: true }) }), t('Snooze')]
  if (isMute(to)) return [tn(count, 'Mute {n} conversation?', 'Mute {n} conversations?', { n }), t('Mute')]
  if (typeof to === 'object') return [tn(count, 'Move {n} conversation to {folder}?', 'Move {n} conversations to {folder}?', { n, folder: placeNameFor(list, to) }), t('Move')]
  if (to === 'trash') return [tn(count, 'Delete {n} conversation?', 'Delete {n} conversations?', { n }), t('Delete')]
  if (to === 'spam') return [tn(count, 'Mark {n} conversation as spam?', 'Mark {n} conversations as spam?', { n }), t('Mark as spam')]
  if (to === 'inbox') return [tn(count, 'Move {n} conversation to Inbox?', 'Move {n} conversations to Inbox?', { n }), t('Move')]
  return [tn(count, 'Mark {n} conversation done?', 'Mark {n} conversations done?', { n }), t('Mark done')]
}

function restoredOf(restored: Answer<'POST /api/restore'>['restored'], gone: Summary[]): Summary[] {
  return restored.flatMap((r) => {
    const m = gone.find((g) => g.accountId === r.accountId && g.folder === r.folder && g.uid === r.was)
    return m && r.uid ? [{ ...m, uid: r.uid, id: listedId({ ...m, uid: r.uid }) }] : []
  })
}

export function useTriage({
  open,
  taskFrom,
  unfollow,
}: {
  open: (i: number) => void
  taskFrom?: (thread: Thread, markDone: (list: Thread[]) => void) => void
  unfollow: (ids: string[]) => void
}) {
  const { accounts, notify, k, folders, refreshFolders, refreshUnread, uncountDrafts, muted, refreshMuted, bodies, draftReplies, scheduled, isOwn, nameOf } = useData()
  const { setOverlay, remember } = useScreen()
  const sendUndoably = useUndoably()
  const { viewRole, viewKey, latestView } = useView()
  const { latest, hold, takeOut, settled, threads, all: bulk, isChecked, setChecked, pickedWith, setMessages, selectThread, selectMessage, setConversation } = useList()
  const facts = threadFacts({ folders, accounts, viewRole, draftReplies, muted, isOwn, nameOf })
  const { folderNameOf, placeNameFor, goesForGood, mayMove, isShared, snoozesHere, staysListed, isDrafts, isDraft, isDone, hasDoneFolder, isDoneUnshared, mayMarkDone, isMuted, isListMuted } = facts
  const { openPage, opensPage, openInBrowser } = usePages()
  const asked = useRef<Thread[] | null>(null)
  function asksFirst(list: Thread[], title: string, confirm: string, run: () => void) {
    if (!bulk || list !== bulk) return false
    if (asked.current === list) {
      asked.current = null
      return false
    }
    setOverlay({ name: 'confirm', title, confirm, run: () => ((asked.current = list), run()) })
    return true
  }

  const asksToMove = (list: Thread[], to: Destination, run: () => void) => asksFirst(list, ...moveQuestion(list, to, placeNameFor), run)

  const { markRead, readOnOpen, star, readUndoably, toggleRead } = useMarking({ facts, asksFirst })
  const { unsubscribe, unsubscribesInOneClick, unsubscribeFromAll } = useUnsubscribing({ facts, asksFirst, move, unfollow })

  function remove(list: Thread[], done: string) {
    if (!list.length) return
    if (list.every(isDrafts)) return asksToMove(list, 'trash', () => remove(list, done)) || discardDrafts(list.flatMap((t) => t.messages))
    const doomed = list.filter(goesForGood)
    if (!doomed.length) return move(list, 'trash', done)
    const from = doomed.every((t) => facts.roleOf(t) === 'spam') ? 'spam' : 'trash'
    setOverlay({ name: 'delete-for-good', threads: list, messages: doomed.reduce((n, t) => n + t.messages.length, 0), from })
  }

  async function discardDrafts(gone: Summary[]) {
    const ids = new Set(gone.map((m) => m.id))
    takeOut(threads.filter((t) => t.messages.every((m) => ids.has(m.id))), ids)
    setConversation((c) => c && { ...c, messages: c.messages.filter((m) => !ids.has(m.id)) })
    uncountDrafts(gone)
    const request = call('POST /api/drafts/delete', { items: gone.map(itemOf) })
    hold(ids, null, request)
    const undoing: Undo = {
      run: async () => {
        const { undo } = await request
        if (!undo) return notify(t('That can’t be undone.'))
        await call('POST /api/drafts/undelete', { undo }).catch((error: ServerError) => {
          if (error.status !== 404) remember(undoing)
          throw error
        })
        notify(tn(gone.length, 'Draft back in Drafts', '{n} drafts back in Drafts'))
        if (viewRole === 'drafts') latest.current.refresh()
        refreshUnread()
      },
    }
    remember(undoing)
    notify(tn(gone.length, 'Draft deleted', '{n} drafts deleted'), true)
    await settled(request)
    refreshUnread()
  }

  const sayReadOnly = (list: Thread[]) => notify(t('You may read mail in {folder}, but not move or delete it.', { folder: folderNameOf(list.find((t) => !mayMove([t]))!) }))

  function sayLeft({ left }: Partial<Moves>) {
    if (!left) return
    notify(tn(left.messages, '{n} message was left out: {error}', '{n} messages were left out: {error}', { error: left.error }), true)
    latest.current.refresh()
  }

  const snoozeRequest = (list: Thread[], at: Date) => call('POST /api/snooze', { threads: list.map((t) => t.conversation()), at: at.toISOString() })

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

  function moveRequest(list: Thread[], to: Destination) {
    if (isSnooze(to)) return snoozeRequest(list, to.until)
    if (isMute(to)) return mutingOf(list, to.list).mute()
    return call('POST /api/move', { ...mailIn(list), to, ...(to === 'trash' && list.some(goesForGood) && { forGood: true }) })
  }

  function askForDoneFolders(accountIds: string[], then: () => void) {
    const making = async () => {
      await Promise.all(accountIds.map((accountId) => call('POST /api/folders/done', { accountId })))
      await refreshFolders()
    }
    setOverlay({
      name: 'confirm',
      title: t('Make a Done folder for {accounts}?', { accounts: accountIds.map(nameOf).join(', ') }),
      detail: t('It’s called “Archive” in other mail apps.'),
      confirm: t('Make folder'),
      run: () => void making().then(then, (e: Error) => notify(e.message)),
    })
  }

  async function move(list: Thread[], to: Destination, done: string, undoneBy?: (undo: Undo) => void) {
    if (!list.length) return
    if (!mayMove(list) && !(isSnooze(to) && snoozesHere(list))) return sayReadOnly(list)
    if (asksToMove(list, to, () => move(list, to, done, undoneBy))) return
    const send = () => sendMove(list, to, done, undoneBy)
    const without = to === 'archive' || isMute(to) ? list.filter((t) => !hasDoneFolder(t)) : []
    if (without.length) return askForDoneFolders([...new Set(without.map((t) => t.accountId))], send)
    await send()
  }

  async function sendMove(list: Thread[], to: Destination, done: string, undoneBy?: (undo: Undo) => void) {
    const moved = list.flatMap((t) => t.messages)
    const staying = list.filter((t) => staysListed(t, to))
    const leaving = new Set(moved.filter((m) => !staying.some((t) => t.messages.includes(m))).map((m) => m.id))
    takeOut(list, leaving)
    const movedFrom = viewKey
    const request = moveRequest(list, to)
    hold(leaving, null, request)
    const undo: Undo = {
      run: async () => {
        const { undo } = await request
        if (isMute(to)) await mutingOf(list, to.list).unmute()
        if (!undo.length) return notify(t('That can’t be undone.'))
        const { restored } = await call('POST /api/restore', { moves: undo })
        const back = restoredOf(restored, moved)
        if (latestView.current === movedFrom) {
          setMessages((ms) => [...ms.filter((m) => !back.some((b) => b.id === m.id)), ...back].sort(newestFirst))
          if (back[0]) selectMessage(back[0].id)
          else if (staying[0]) selectThread(staying[0])
          if (back.length < restored.length) latest.current.refresh()
        }
        notify(tn(list.length, 'Moved back', '{n} moved back'))
        refreshUnread()
      },
    }
    if (to === 'trash' && list.every(goesForGood)) notify(done)
    else if (undoneBy) undoneBy(undo)
    else (remember(undo), notify(done, true))
    if (await settled(request)) sayLeft(await request)
    refreshUnread()
  }

  function markDone(list: Thread[], undoneBy?: (undo: Undo) => void) {
    if (!list.length) return
    if (list.every(isDraft)) return notify(t('Drafts aren’t marked done: send them or delete them.'))
    if (!list.some(isFeed) && !mayMove(list)) return sayReadOnly(list)
    const allowed = list.filter(mayMarkDone)
    if (!allowed.length) {
      if (list.every(isDone)) return notify(t('That’s done already.'))
      if (list.every(isDoneUnshared)) return notify(t('Mail here can’t be marked done, as its Done folder isn’t shared with you.'))
      return notify(t('Mail in Sent, All Mail, Spam or Trash isn’t marked done.'))
    }
    if (asksToMove(list, 'archive', () => markDone(list, undoneBy))) return
    if (allowed.some(isFeed)) readUndoably(allowed)
    else move(allowed, 'archive', tn(allowed.length, 'Marked done', '{n} marked done'), undoneBy)
  }

  function toggleSpam(list: Thread[]) {
    if (feedsCannot(list, t('Feed items can’t be marked spam.'), notify)) return
    if (viewRole === 'spam') return move(list, 'inbox', tn(list.length, 'Moved to Inbox', '{n} moved to Inbox'))
    const offering = list.filter(unsubscribesInOneClick)
    return offering.length ? markSpamUnsubscribing(list, offering) : move(list, 'spam', tn(list.length, 'Marked spam', '{n} marked spam'))
  }

  async function markSpamUnsubscribing(list: Thread[], offering: Thread[]) {
    const results = await unsubscribeFromAll(offering)
    const count = results.filter((r) => r.how === 'one-click' || r.how === 'mail').length
    const done = count
      ? tn(list.length, 'Marked spam and unsubscribed', '{n} marked spam, unsubscribed from {count}', { count })
      : tn(list.length, 'Marked spam, but couldn’t unsubscribe', '{n} marked spam, unsubscribed from {count}', { count })
    move(list, 'spam', done)
  }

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

  function snooze(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be snoozed.'), notify)) return
    if (list.some(goesForGood)) return notify(t('Mail in Spam or Trash isn’t snoozed.'))
    if (isShared(list) && !snoozesHere(list)) return notify(t('Pick mail of one kind to snooze: yours, or what others read too.'))
    const onPick = (at: Date) => (viewRole === 'snoozed' ? snoozeAgain(list, at) : move(list, { until: at }, snoozedText(list, at)))
    setOverlay({ name: 'when', title: t('Snooze until'), choices: snoozeChoices(), onPick })
  }

  function snoozedText(list: Thread[], at: Date) {
    const time = describe(at, new Date(), { inSentence: true })
    return snoozesHere(list) ? tn(list.length, 'Snoozed for you until {time}', '{n} snoozed for you until {time}', { time }) : tn(list.length, 'Snoozed until {time}', '{n} snoozed until {time}', { time })
  }

  function snoozeAgain(list: Thread[], at: Date) {
    if (asksToMove(list, { until: at }, () => snoozeAgain(list, at))) return
    setChecked(new Set())
    const wokeAt = Map.groupBy(list, (thread) => snoozeJobOf(thread)?.at)
    const request = snoozeRequest(list, at)
    const done = snoozedText(list, at)
    if (wokeAt.has(undefined)) return void settled(request).then((sent) => sent && notify(done))
    sendUndoably(request, done, () => Promise.all([...wokeAt].map(([was, threads]) => snoozeRequest(threads, new Date(was as string)))))
  }

  function snoozeJobOf(thread: Thread) {
    const inThread = (m: { uid?: number | null; messageId: string | null }) => thread.messages.some((s) => s.uid === m.uid || (m.messageId && s.messageId === m.messageId))
    return scheduled.snoozed.find((j) => j.accountId === thread.accountId && j.folder === thread.folder && j.messages.some(inThread))
  }

  function wakeOf(thread: Thread) {
    const job = snoozeJobOf(thread)
    return job && describe(new Date(job.at))
  }

  const { shownLabels, chooseLabels, labelAs, labelMenu } = useLabels({ labelsOf: facts.labelsOf, asksFirst })
  const { chooseFolder, ...filing } = useFiling({ facts, asksFirst, move, sayReadOnly, labelAs, sayLeft })
  const drag = useMailDrag({ mayMove, labelAs, ...filing })

  const { openAt: openMenuAt, menu: rowMenu } = useContextMenu({ withKeys: true })

  function openRowMenu(i: number, at: MenuPlace) {
    const row = threads[i]
    if (!row) return
    const list = pickedWith(row)
    if (!isChecked(row)) {
      setChecked(new Set())
      selectThread(row)
    }
    openMenuAt(at, rowCommands(i, list))
  }

  const acting = {
    triage: { ...facts, markDone, star, toggleRead, remove, move, chooseFolder, chooseLabels, snooze, unsubscribe, toggleMute, toggleSpam, openInBrowser, opensPage, mailingListOf, toggleMuteList, muteListLabel },
    viewRole,
    taskFrom,
  }

  function rowCommands(i: number, list: Thread[]): Command[] {
    const item = (id: ConversationActionId, group: string, more?: Partial<Command>): Command[] => {
      const { available, ...action } = onConversations(id, list, acting)
      return available ? [{ id: `row-${id}`, ...action, group, keys: k(id), ...more }] : []
    }
    return [
      ...(list.length === 1 ? [{ id: 'row-open', label: t('Open'), group: 'open', keys: k('open'), run: () => open(i) }] : []),
      ...item('read', 'mark'),
      ...item('star', 'mark'),
      ...item('done', 'mark'),
      ...item('move', 'file'),
      ...item('label', 'file'),
      ...item('snooze', 'file'),
      ...item('unsnooze', 'file'),
      ...item('mute', 'file'),
      ...item('mute-list', 'file'),
      ...item('task', 'file'),
      ...item('browser', 'other'),
      ...item('unsubscribe', 'other'),
      ...item('spam', 'bad', { danger: true }),
      ...item('delete', 'bad', { danger: true }),
    ]
  }

  return {
    confirmed: (list: Thread[]) => void (asked.current = list),
    ...facts,
    ...drag,
    remove,
    discardDrafts,
    move,
    markRead,
    readOnOpen,
    star,
    toggleRead,
    markDone,
    toggleMute,
    mailingListOf,
    toggleMuteList,
    muteListLabel,
    openPage,
    openInBrowser,
    opensPage,
    toggleSpam,
    snooze,
    wakeOf,
    unsubscribe,
    chooseFolder,
    shownLabels,
    chooseLabels,
    labelMenu,
    rowMenu,
    openMenuAt,
    openRowMenu,
    acting,
    canMarkDone: (thread: Thread) => onConversations('done', [thread], acting).available,
  }
}

export type Acting = ReturnType<typeof useTriage>['acting']
