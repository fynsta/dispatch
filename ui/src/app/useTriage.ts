import { useEffect, useRef } from 'react'
import { call, itemOf } from '../api'
import { displayName } from '../../../server/text/addresses.ts'
import { sameName } from '../../../server/text/fold.ts'
import { folderName, NO_FOLDERS } from '../mail/folders'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { feedsCannot, isFeed, threadFacts, type Destination } from '../mail/threadFacts'
import { many, type Thread } from '../mail/threads'
import { listedId, newestFirst } from '../../../server/mail/listed.ts'
import { useContextMenu } from '../components/ContextMenu'
import { describe, snoozeChoices } from '../times'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { Undo } from './screen'
import { useLabels } from './useLabels'
import { useMailDrag } from './useMailDrag'
import { usePages } from './usePages'
import type { Answer } from '../../../server/api/routes.ts'
import type { MailingList, MutedList, Summary } from '../../../server/api/mail.ts'
import { deletesForGood, mayIn, takesMail } from '../../../server/mail/foldernames.ts'
import { folderRefuses } from './folders'
import { onConversations, type ConversationActionId } from './actions'
import { SECOND_MS } from '../../../server/text/dates.ts'
import { phrase } from '../../../server/text/i18n.ts'

type Unsubscribed = { thread: Thread; sender: string; how: Answer<'POST /api/unsubscribe'>['how'] | 'failed'; url?: string; error?: string }

const UNSUBSCRIBED = {
  page: { andDone: phrase('Opened {sender}’s unsubscribe page, marked done'), alone: phrase('Opened {sender}’s unsubscribe page') },
  mail: { andDone: phrase('Unsubscribed from {sender} by mail, marked done'), alone: phrase('Unsubscribed from {sender} by mail') },
  'one-click': { andDone: phrase('Unsubscribed from {sender}, marked done'), alone: phrase('Unsubscribed from {sender}') },
}

type Flag = 'seen' | 'starred'
type FolderOf = ReturnType<typeof threadFacts>['folderOf']

const isSnooze = (to: Destination): to is { until: Date } => typeof to === 'object' && 'until' in to
const isMute = (to: Destination): to is { mute: true; list?: MailingList } => typeof to === 'object' && 'mute' in to
const rightOf = (name: Flag) => (name === 'seen' ? 'seen' : 'flag')

function moveQuestion(list: Thread[], to: Destination, folderOf: FolderOf): [string, string] {
  const n = many(list)
  const count = list.length
  if (isSnooze(to)) return [tn(count, 'Snooze {n} conversation until {time}?', 'Snooze {n} conversations until {time}?', { n, time: describe(to.until, new Date(), { inSentence: true }) }), t('Snooze')]
  if (isMute(to)) return [tn(count, 'Mute {n} conversation?', 'Mute {n} conversations?', { n }), t('Mute')]
  if (typeof to === 'object') {
    const folder = folderOf({ accountId: list[0].accountId, folder: to.path })
    return [tn(count, 'Move {n} conversation to {folder}?', 'Move {n} conversations to {folder}?', { n, folder: folder ? folderName(folder) : to.path }), t('Move')]
  }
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
  const { accounts, settings, notify, k, bodies, folders, refreshFolders, makeFolder, refreshUnread, countUnread, uncountDrafts, refreshMuted, muted, draftReplies, scheduled, isOwn, nameOf } = useData()
  const { setOverlay, remember, forget } = useScreen()
  const { viewRole, viewKey, latestView } = useView()
  const { latest, hold, takeOut, settled, threads, all: bulk, isChecked, setChecked, pickedWith, setMessages, selectThread, selectMessage, setConversation, openThread, close } = useList()
  const facts = threadFacts({ folders, accounts, viewRole, draftReplies, muted, isOwn })
  const { folderOf, mayMove, mayMark, isShared, snoozesHere, labelsOf, hasLabels, staysListed, isDrafts, isDraft, isDone, hasDoneFolder, isDoneUnshared, isDoneless, isMuted, isListMuted } = facts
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
  const goesForGood = (thread: Thread) => deletesForGood(folderOf(thread))

  function remove(list: Thread[], done: string) {
    if (!list.length) return
    if (list.every(isDrafts)) return asksFirst(list, ...moveQuestion(list, 'trash', folderOf), () => remove(list, done)) || discardDrafts(list.flatMap((t) => t.messages))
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
    remember({
      run: async () => {
        const { undo } = await request
        if (!undo) return notify(t('That can’t be undone.'))
        await call('POST /api/drafts/undelete', { undo })
        notify(tn(gone.length, 'Draft back in Drafts', '{n} drafts back in Drafts'))
        if (viewRole === 'drafts') latest.current.refresh()
        refreshUnread()
      },
    })
    notify(tn(gone.length, 'Draft deleted', '{n} drafts deleted'), true)
    await settled(request)
    refreshUnread()
  }

  const refusingFolder = (list: Parameters<FolderOf>[0][], right: Parameters<typeof mayIn>[1]) => {
    const folder = list.map(folderOf).find((f) => !mayIn(f, right))
    return folder ? folderName(folder) : ''
  }

  const sayReadOnly = (list: Thread[]) => notify(t('You may read mail in {folder}, but not move or delete it.', { folder: refusingFolder(list, 'move') }))

  async function sendUndoably(request: Promise<unknown>, done: string, undoWith: () => Promise<unknown>) {
    const undo: Undo = { run: async () => (await request, await undoWith(), notify(t('Undone'))) }
    remember(undo)
    notify(done, true)
    if (!(await settled(request))) forget(undo)
  }

  function mutingOf(list: Thread[], mailingList?: MailingList) {
    if (!mailingList) {
      return {
        mute: () => call('POST /api/mute', { threads: list.map((t) => ({ ...t.conversation(), subject: t.subject })) }).finally(refreshMuted),
        unmute: () => call('POST /api/unmute', { threads: list.map((t) => t.conversation()) }).finally(refreshMuted),
      }
    }
    const listed: MutedList = { accountId: list[0].accountId, id: mailingList.id, name: mailingList.name }
    return {
      mute: () =>
        call('POST /api/mute-list', { list: listed, threads: list.map((t) => t.conversation()) })
          .then((r) => (latest.current.refresh(), r))
          .finally(refreshMuted),
      unmute: () => call('POST /api/unmute-list', { list: listed }).finally(refreshMuted),
    }
  }

  const snoozeRequest = (list: Thread[], at: Date) => call('POST /api/snooze', { threads: list.map((t) => t.conversation()), at: at.toISOString() })

  function moveRequest(list: Thread[], to: Destination) {
    if (isSnooze(to)) return snoozeRequest(list, to.until)
    if (isMute(to)) return mutingOf(list, to.list).mute()
    const items = list.flatMap((t) => t.messages).map(itemOf)
    return call('POST /api/move', { items, conversations: list.map((t) => t.conversation()), to, ...(to === 'trash' && list.some(goesForGood) && { forGood: true }) })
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
    if (asksFirst(list, ...moveQuestion(list, to, folderOf), () => move(list, to, done, undoneBy))) return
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
    const firstSnoozed = isSnooze(to) && list.some((t) => !folders[t.accountId]?.byRole('snoozed'))
    if ((await settled(request)) && firstSnoozed) refreshFolders().catch(() => {})
    refreshUnread()
  }

  function sendFlag(list: Summary[], name: Flag, to: boolean) {
    const ids = new Set(list.map((m) => m.id))
    if (name === 'seen') for (const m of list) if (m.seen !== to && folderOf(m)?.role === 'inbox') countUnread(m.accountId, to ? -1 : 1)
    const flagged = (m: Summary) => ({ ...m, [name]: to })
    setMessages((all) => all.map((m) => (ids.has(m.id) ? flagged(m) : m)))
    const request = call('POST /api/flag', { items: list.map(itemOf), flag: name, value: to })
    hold(ids, flagged, request)
    if (name === 'seen') request.then(refreshUnread, refreshUnread)
    return request
  }

  function flag(list: Summary[], name: Flag, value: boolean) {
    const allowed = list.filter((m) => mayIn(folderOf(m), rightOf(name)))
    if (allowed.length) void settled(sendFlag(allowed, name, value))
  }

  function flagUndoably(list: Summary[], name: Flag, value: boolean, done: string) {
    if (list.some((m) => !mayIn(folderOf(m), rightOf(name)))) {
      const folder = refusingFolder(list, rightOf(name))
      return notify(name === 'seen' ? t('You may not mark mail read or unread in {folder}.', { folder }) : t('You may not star mail in {folder}.', { folder }))
    }
    if (!list.length) return
    const before = list.filter((m) => m[name] !== value)
    sendUndoably(sendFlag(list, name, value), done, () => settled(sendFlag(before, name, !value)))
  }

  const readLater = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(
    () => () => {
      readLater.current.forEach(clearTimeout)
      readLater.current = []
    },
    [openThread?.id],
  )
  function readOnOpen(summary: Summary) {
    const when = settings.markRead
    if (when === 'open') flag([summary], 'seen', true)
    else if (when === 'later') readLater.current.push(setTimeout(() => flag([summary], 'seen', true), 3 * SECOND_MS))
  }

  function star(list: Thread[]) {
    if (!list.length) return
    const on = list.some((t) => !t.starred)
    const n = many(list)
    if (asksFirst(list, on ? tn(list.length, 'Star {n} conversation?', 'Star {n} conversations?', { n }) : tn(list.length, 'Unstar {n} conversation?', 'Unstar {n} conversations?', { n }), on ? t('Star') : t('Unstar'), () => star(list))) return
    const affected = on ? list.filter((t) => !t.starred).map((t) => t.latest) : list.flatMap((t) => t.messages.filter((m) => m.starred))
    flagUndoably(affected, 'starred', on, on ? tn(list.length, 'Starred', '{n} starred') : tn(list.length, 'Unstarred', '{n} unstarred'))
  }

  function toggleRead(list: Thread[]) {
    if (!list.length) return
    const on = list.some((t) => !t.seen)
    const n = many(list)
    if (asksFirst(list, on ? tn(list.length, 'Mark {n} conversation read?', 'Mark {n} conversations read?', { n }) : tn(list.length, 'Mark {n} conversation unread?', 'Mark {n} conversations unread?', { n }), on ? t('Mark read') : t('Mark unread'), () => toggleRead(list))) return
    const affected = on ? list.flatMap((t) => t.messages.filter((m) => !m.seen)) : list.map((t) => t.latest)
    if (!on && list.some((t) => t.id === openThread?.id)) close()
    setChecked(new Set())
    flagUndoably(affected, 'seen', on, on ? tn(list.length, 'Marked read', '{n} marked read') : tn(list.length, 'Marked unread', '{n} marked unread'))
  }

  function markDone(list: Thread[], undoneBy?: (undo: Undo) => void) {
    if (list.length && list.every(isDraft)) return notify(t('Drafts aren’t marked done: send them or delete them.'))
    if (list.length && !list.some(isFeed) && !mayMove(list)) return sayReadOnly(list)
    if (list.length && list.every(isDoneless)) {
      if (list.every(isDone)) return notify(t('That’s done already.'))
      if (list.every(isDoneUnshared)) return notify(t('Mail here can’t be marked done, as its Done folder isn’t shared with you.'))
      return notify(t('Mail in Sent, All Mail, Spam or Trash isn’t marked done.'))
    }
    if (asksFirst(list, ...moveQuestion(list, 'archive', folderOf), () => markDone(list, undoneBy))) return
    list = list.filter((t) => !isDoneless(t))
    if (!list.some(isFeed)) return move(list, 'archive', tn(list.length, 'Marked done', '{n} marked done'), undoneBy)
    setChecked(new Set())
    flagUndoably(
      list.flatMap((t) => t.messages.filter((m) => !m.seen)),
      'seen',
      true,
      tn(list.length, 'Marked read', '{n} marked read'),
    )
  }

  function toggleMute(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be muted.'), notify)) return
    if (isShared(list)) return notify(t('Mail others share with you can’t be muted.'))
    if (!list.every(isMuted)) return move(list, { mute: true }, tn(list.length, 'Muted and marked done', '{n} muted and marked done'))
    if (asksFirst(list, tn(list.length, 'Unmute {n} conversation?', 'Unmute {n} conversations?', { n: many(list) }), t('Unmute'), () => toggleMute(list))) return
    setChecked(new Set())
    const { mute, unmute } = mutingOf(list)
    sendUndoably(unmute(), tn(list.length, 'Unmuted', '{n} unmuted'), mute)
  }

  const mailingListOf = (thread: Thread) => thread.newestWith((m) => bodies.ready(m)?.list)

  function toggleMuteList(thread: Thread) {
    const list = mailingListOf(thread)
    if (!list) return notify(t('This conversation didn’t come through a mailing list.'))
    if (isShared([thread])) return notify(t('Mail others share with you can’t be muted.'))
    if (!isListMuted(thread.accountId, list)) return move([thread], { mute: true, list }, t('Muted {list} and marked its mail done', { list: list.name }))
    const { mute, unmute } = mutingOf([thread], list)
    sendUndoably(unmute(), t('Unmuted {list}', { list: list.name }), mute)
  }

  const muteListLabel = (thread: Thread) => {
    const list = mailingListOf(thread)
    return list && isListMuted(thread.accountId, list) ? named('Unmute {list}', { list: list.name }) : named('Mute the list {list}', { list: list?.name ?? '' })
  }

  function toggleSpam(list: Thread[]) {
    if (feedsCannot(list, t('Feed items can’t be marked spam.'), notify)) return
    if (viewRole === 'spam') move(list, 'inbox', tn(list.length, 'Moved to Inbox', '{n} moved to Inbox'))
    else {
      const confirmed = list.filter((thread) => bodies.ready(unsubscribingThrough(thread))?.unsubscribe === 'one-click')
      if (confirmed.length) void markSpamUnsubscribing(list, confirmed)
      else move(list, 'spam', tn(list.length, 'Marked spam', '{n} marked spam'))
    }
  }

  async function markSpamUnsubscribing(list: Thread[], confirmed: Thread[]) {
    notify(t('Unsubscribing…'), false, 15 * SECOND_MS)
    const results = await Promise.all(confirmed.map(unsubscribeFrom))
    const count = results.filter((r) => r.how === 'one-click' || r.how === 'mail').length
    const done = count
      ? tn(list.length, 'Marked spam and unsubscribed', '{n} marked spam, unsubscribed from {count}', { count })
      : tn(list.length, 'Marked spam, but couldn’t unsubscribe', '{n} marked spam, unsubscribed from {count}', { count })
    move(list, 'spam', done)
  }

  function snooze(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be snoozed.'), notify)) return
    if (list.some(goesForGood)) return notify(t('Mail in Spam or Trash isn’t snoozed.'))
    if (isShared(list) && !snoozesHere(list)) return notify(t('Pick mail of one kind to snooze: yours, or what others read too.'))
    const pick = (at: Date) => {
      const done = snoozesHere(list)
        ? tn(list.length, 'Snoozed for you until {time}', '{n} snoozed for you until {time}', { time: describe(at, new Date(), { inSentence: true }) })
        : tn(list.length, 'Snoozed until {time}', '{n} snoozed until {time}', { time: describe(at, new Date(), { inSentence: true }) })
      if (viewRole !== 'snoozed') return move(list, { until: at }, done)
      if (asksFirst(list, ...moveQuestion(list, { until: at }, folderOf), () => pick(at))) return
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

  async function unsubscribe(list: Thread[]) {
    if (!list.length) return
    if (list.some(isFeed)) return unfollow([...new Set(list.filter(isFeed).map((t) => t.latest.feed).filter((id): id is string => Boolean(id)))])
    if (asksFirst(list, tn(list.length, 'Unsubscribe from {n} conversation?', 'Unsubscribe from {n} conversations?', { n: many(list) }), t('Unsubscribe'), () => unsubscribe(list))) return
    notify(t('Unsubscribing…'), false, 15 * SECOND_MS)
    const results = await Promise.all(list.map(unsubscribeFrom))
    for (const r of results) if (r.how === 'page' && r.url) openPage(r.url, false)
    const done = results.filter((r) => r.how !== 'none' && r.how !== 'failed')
    const left = results.length - done.length
    const [one] = results
    if (results.length > 1) {
      if (!done.length) return notify(t('None of the {n} could be unsubscribed from', { n: left }), false, 6 * SECOND_MS)
      const unsubscribed = done.map((r) => r.thread)
      if (!unsubscribed.every(hasDoneFolder)) {
        const said = left ? t('Unsubscribed from {n}; {left} could not be unsubscribed from', { n: done.length, left }) : t('Unsubscribed from {n}', { n: done.length })
        return notify(said)
      }
      return move(
        unsubscribed,
        'archive',
        left
          ? tn(done.length, 'Unsubscribed from {n} and marked it done; {left} could not be unsubscribed from', 'Unsubscribed from {n} and marked them done; {left} could not be unsubscribed from', { left })
          : tn(done.length, 'Unsubscribed from {n} and marked it done', 'Unsubscribed from {n} and marked them done'),
      )
    }
    if (one.how === 'failed') return notify(t('Couldn’t unsubscribe: {error}', { error: one.error ?? '' }), false, 6 * SECOND_MS)
    if (one.how === 'none') return notify(t('{sender} offers no way to unsubscribe', { sender: one.sender }), false, 6 * SECOND_MS)
    const said = UNSUBSCRIBED[one.how]
    if (hasDoneFolder(one.thread)) move([one.thread], 'archive', t(said.andDone, { sender: one.sender }))
    else notify(t(said.alone, { sender: one.sender }))
  }

  function unsubscribingThrough(thread: Thread) {
    const theirs = thread.fromOthers(isOwn)
    return theirs.findLast((m) => (bodies.ready(m)?.unsubscribe ?? 'none') !== 'none') ?? theirs.at(-1) ?? thread.latest
  }

  async function unsubscribeFrom(thread: Thread): Promise<Unsubscribed> {
    const m = unsubscribingThrough(thread)
    const sender = displayName(m.from)
    try {
      return { thread, sender, ...(await call('POST /api/unsubscribe', itemOf(m))) }
    } catch (e) {
      return { thread, sender, how: 'failed', error: (e as Error).message }
    }
  }

  function chooseFolder(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be moved to a folder.'), notify)) return
    if (!mayMove(list)) return sayReadOnly(list)
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify(t('Pick conversations from one account to move them to a folder.'))
    const [accountId] = accountIds
    const here = new Set(list.map((t) => t.folder))
    const own = folders[accountId] ?? NO_FOLDERS
    const commands = own.all
      .filter((f) => !here.has(f.path) && takesMail(f))
      .map((f) => ({ id: f.path, label: folderName(f), group: nameOf(accountId), run: () => move(list, { path: f.path }, tn(list.length, 'Moved to {folder}', '{n} moved to {folder}', { folder: folderName(f) })) }))
    const account = accounts!.find((a) => a.id === accountId)!
    function typed(name: string) {
      if (own.all.some((f) => [f.name, f.path, folderName(f)].some((n) => sameName(n, name)))) return null
      return (
        folderRefuses(account, own.all, name, null) ?? {
          id: 'new-folder',
          ...named('New folder {name}', { name }),
          group: nameOf(accountId),
          run: async () => {
            try {
              const { path } = await makeFolder(accountId, name)
              move(list, { path }, tn(list.length, 'Moved to the new folder {name}', '{n} moved to the new folder {name}', { name }))
            } catch (e) {
              notify((e as Error).message)
            }
          },
        }
      )
    }
    setOverlay({ name: 'palette', commands, placeholder: t('Move to folder…'), typed })
  }

  const { shownLabels, chooseLabels, labelAs, labelMenu } = useLabels({ labelsOf, asksFirst })
  const drag = useMailDrag({ mayMove, move, labelAs })

  const { openAt, menu: rowMenu } = useContextMenu({ withKeys: true })

  function openRowMenu(i: number, x: number, y: number) {
    const row = threads[i]
    if (!row) return
    const list = pickedWith(row)
    if (!isChecked(row)) {
      setChecked(new Set())
      selectThread(row)
    }
    openAt(x, y, rowCommands(i, list))
  }

  const acting = {
    triage: { isDoneless, markDone, star, toggleRead, remove, move, chooseFolder, chooseLabels, snooze, unsubscribe, isMuted, toggleMute, toggleSpam, openInBrowser, opensPage, mailingListOf, toggleMuteList, muteListLabel, mayMove, mayMark, isShared, snoozesHere, hasLabels, goesForGood },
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
    flag,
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
    goesForGood,
    toggleSpam,
    snooze,
    wakeOf,
    unsubscribe,
    chooseFolder,
    shownLabels,
    chooseLabels,
    labelMenu,
    rowMenu,
    openRowMenu,
    acting,
    canMarkDone: (thread: Thread) => onConversations('done', [thread], acting).available,
  }
}

export type Acting = ReturnType<typeof useTriage>['acting']
