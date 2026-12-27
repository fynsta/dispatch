import { useRef } from 'react'
import { call, itemOf } from '../api'
import { sameName } from '../../../server/text/fold.ts'
import { folderName, NO_FOLDERS } from '../mail/folders'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { feedsCannot, isFeed, threadFacts, type Destination, type ThreadFacts } from '../mail/threadFacts'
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
import { useMarking } from './useMarking'
import { useMuting } from './useMuting'
import { usePages } from './usePages'
import { useUnsubscribing } from './useUnsubscribing'
import type { Answer } from '../../../server/api/routes.ts'
import type { MailingList, Summary } from '../../../server/api/mail.ts'
import { takesMail } from '../../../server/mail/foldernames.ts'
import { folderRefuses } from './folders'
import { onConversations, type ConversationActionId } from './actions'

export type AsksFirst = (list: Thread[], title: string, confirm: string, run: () => void) => boolean
export type SendUndoably = (request: Promise<unknown>, done: string, undoWith: () => Promise<unknown>) => Promise<void>
export type Move = (list: Thread[], to: Destination, done: string, undoneBy?: (undo: Undo) => void) => Promise<unknown>

const isSnooze = (to: Destination): to is { until: Date } => typeof to === 'object' && 'until' in to
const isMute = (to: Destination): to is { mute: true; list?: MailingList } => typeof to === 'object' && 'mute' in to

function moveQuestion(list: Thread[], to: Destination, folderNameOf: ThreadFacts['folderNameOf']): [string, string] {
  const n = many(list)
  const count = list.length
  if (isSnooze(to)) return [tn(count, 'Snooze {n} conversation until {time}?', 'Snooze {n} conversations until {time}?', { n, time: describe(to.until, new Date(), { inSentence: true }) }), t('Snooze')]
  if (isMute(to)) return [tn(count, 'Mute {n} conversation?', 'Mute {n} conversations?', { n }), t('Mute')]
  if (typeof to === 'object') {
    const folder = folderNameOf({ accountId: list[0].accountId, folder: to.path })
    return [tn(count, 'Move {n} conversation to {folder}?', 'Move {n} conversations to {folder}?', { n, folder }), t('Move')]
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
  const { accounts, notify, k, folders, refreshFolders, makeFolder, refreshUnread, uncountDrafts, muted, draftReplies, scheduled, isOwn, nameOf } = useData()
  const { setOverlay, remember, forget } = useScreen()
  const { viewRole, viewKey, latestView } = useView()
  const { latest, hold, takeOut, settled, threads, all: bulk, isChecked, setChecked, pickedWith, setMessages, selectThread, selectMessage, setConversation } = useList()
  const facts = threadFacts({ folders, accounts, viewRole, draftReplies, muted, isOwn })
  const { folderNameOf, goesForGood, mayMove, isShared, snoozesHere, staysListed, isDrafts, isDraft, isDone, hasDoneFolder, isDoneUnshared, mayMarkDone } = facts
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

  const { markRead, readOnOpen, star, readUndoably, toggleRead } = useMarking({ facts, asksFirst, sendUndoably })
  const { mutingOf, toggleMute, mailingListOf, toggleMuteList, muteListLabel } = useMuting({ facts, asksFirst, sendUndoably, move })
  const { unsubscribe, unsubscribesInOneClick, unsubscribeFromAll } = useUnsubscribing({ facts, asksFirst, move, unfollow })

  function remove(list: Thread[], done: string) {
    if (!list.length) return
    if (list.every(isDrafts)) return asksFirst(list, ...moveQuestion(list, 'trash', folderNameOf), () => remove(list, done)) || discardDrafts(list.flatMap((t) => t.messages))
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

  const sayReadOnly = (list: Thread[]) => notify(t('You may read mail in {folder}, but not move or delete it.', { folder: folderNameOf(list.find((t) => !mayMove([t]))!) }))

  async function sendUndoably(request: Promise<unknown>, done: string, undoWith: () => Promise<unknown>) {
    const undo: Undo = { run: async () => (await request, await undoWith(), notify(t('Undone'))) }
    remember(undo)
    notify(done, true)
    if (!(await settled(request))) forget(undo)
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
    if (asksFirst(list, ...moveQuestion(list, to, folderNameOf), () => move(list, to, done, undoneBy))) return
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
    await settled(request)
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
    if (asksFirst(list, ...moveQuestion(list, 'archive', folderNameOf), () => markDone(list, undoneBy))) return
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

  function snooze(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be snoozed.'), notify)) return
    if (list.some(goesForGood)) return notify(t('Mail in Spam or Trash isn’t snoozed.'))
    if (isShared(list) && !snoozesHere(list)) return notify(t('Pick mail of one kind to snooze: yours, or what others read too.'))
    const pick = (at: Date) => {
      const done = snoozesHere(list)
        ? tn(list.length, 'Snoozed for you until {time}', '{n} snoozed for you until {time}', { time: describe(at, new Date(), { inSentence: true }) })
        : tn(list.length, 'Snoozed until {time}', '{n} snoozed until {time}', { time: describe(at, new Date(), { inSentence: true }) })
      if (viewRole !== 'snoozed') return move(list, { until: at }, done)
      if (asksFirst(list, ...moveQuestion(list, { until: at }, folderNameOf), () => pick(at))) return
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

  const { shownLabels, chooseLabels, labelAs, labelMenu } = useLabels({ labelsOf: facts.labelsOf, asksFirst })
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
    openRowMenu,
    acting,
    canMarkDone: (thread: Thread) => onConversations('done', [thread], acting).available,
  }
}

export type Acting = ReturnType<typeof useTriage>['acting']
