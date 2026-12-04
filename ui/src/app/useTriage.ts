import { useEffect, useRef } from 'react'
import { call, itemOf } from '../api'
import { displayName } from '../../../server/text/addresses.ts'
import { sameName } from '../../../server/text/fold.ts'
import { folderName } from '../mail/folders'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { feedsCannot, isFeed, threadFacts } from '../mail/threadFacts'
import { conversationOf, many, newestWith, type Thread } from '../mail/threads'
import { listedId, newestFirst } from '../../../server/mail/listed.ts'
import { browse } from '../browser'
import { useContextMenu } from '../components/ContextMenu'
import { describe, snoozeChoices } from '../times'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { Undo } from './screen'
import { shownHost } from '../../../server/net/hosts.ts'
import { useLabels } from './useLabels'
import { useMailDrag } from './useMailDrag'
import type { Answer } from '../../../server/api/routes.js'
import type { DraftReply, MailingList, Summary } from '../../../server/api/mail.js'
import { deletesForGood, mayIn, takesMail } from '../../../server/mail/foldernames.ts'
import { folderRefuses } from './folders'
import { onConversations, type ConversationActionId } from './actions'

export type Destination = 'archive' | 'trash' | 'spam' | 'inbox' | { path: string } | { until: Date } | { mute: true; list?: MailingList }
type Unsubscribed = { thread: Thread; sender: string; how: Answer<'POST /api/unsubscribe'>['how'] | 'failed'; url?: string; error?: string }

export function useTriage({
  open,
  taskFrom,
  unfollow,
}: {
  open: (i: number) => void
  taskFrom?: (thread: Thread, markDone: (list: Thread[]) => void) => void
  unfollow: (ids: string[]) => void
}) {
  const { accounts, settings, notify, k, bodies, folders, refreshFolders, makeFolder, refreshUnread, countUnread, setDraftCounts, setDraftReplies, refreshMuted, muted, draftReplies, scheduled, isOwn, roleOf, nameOf, desktop } = useData()
  const { setOverlay, remember, forget } = useScreen()
  const { viewRole, viewKey, latestView } = useView()
  const { latest, reload, hold, threads, all: bulk, index, isChecked, setChecked, pickedWith, setMessages, selectThread, selectMessage, setConversation, openThread, alone, close, oldestOnTop } = useList()
  const facts = threadFacts({ folders, accounts, viewRole, draftReplies, muted, isOwn })
  const { folderOf, mayMove, mayMark, isShared, snoozesHere, labelsOf, hasLabels, leavesInboxOnly, isDrafts, isDraft, isDone, isDoneless, isMuted, isListMuted } = facts
  const canOpen = desktop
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
  function moveQuestion(list: Thread[], to: Destination): [string, string] {
    const n = many(list)
    const count = list.length
    if (typeof to === 'object' && 'until' in to) return [tn(count, 'Snooze {n} conversation until {time}?', 'Snooze {n} conversations until {time}?', { n, time: describe(to.until, new Date(), { inSentence: true }) }), t('Snooze')]
    if (typeof to === 'object' && 'mute' in to) return [tn(count, 'Mute {n} conversation?', 'Mute {n} conversations?', { n }), t('Mute')]
    if (typeof to === 'object') {
      const folder = folderOf({ accountId: list[0].accountId, folder: to.path })
      return [tn(count, 'Move {n} conversation to {folder}?', 'Move {n} conversations to {folder}?', { n, folder: folder ? folderName(folder) : to.path }), t('Move')]
    }
    if (to === 'trash') return [tn(count, 'Delete {n} conversation?', 'Delete {n} conversations?', { n }), t('Delete')]
    if (to === 'spam') return [tn(count, 'Mark {n} conversation as spam?', 'Mark {n} conversations as spam?', { n }), t('Mark as spam')]
    if (to === 'inbox') return [tn(count, 'Move {n} conversation to Inbox?', 'Move {n} conversations to Inbox?', { n }), t('Move')]
    return [tn(count, 'Mark {n} conversation done?', 'Mark {n} conversations done?', { n }), t('Mark done')]
  }
  const listNow = useRef({ threads, index })
  listNow.current = { threads, index }
  function nextAfter(leaving: Set<Thread>) {
    const { threads, index: at } = listNow.current
    const ids = new Set([...leaving].map((t) => t.id))
    const stays = (t: Thread) => !ids.has(t.id)
    const here = threads[at]
    if (!here || stays(here)) return here
    const below = threads.slice(at + 1).find(stays)
    const above = threads.slice(0, at).findLast(stays)
    return oldestOnTop ? (below ?? above) : (above ?? below)
  }

  function remove(list: Thread[], done: string) {
    if (!list.length) return
    if (list.every(isDrafts)) return asksFirst(list, ...moveQuestion(list, 'trash'), () => remove(list, done)) || discardDrafts(list.flatMap((t) => t.messages))
    const doomed = list.filter(goesForGood)
    if (!doomed.length) return move(list, 'trash', done)
    const from = doomed.every((t) => facts.roleOf(t) === 'spam') ? 'spam' : 'trash'
    setOverlay({ name: 'delete-for-good', threads: list, messages: doomed.reduce((n, t) => n + t.messages.length, 0), from })
  }

  const goesForGood = (thread: Thread) => deletesForGood(folderOf(thread))

  async function discardDrafts(gone: Summary[]) {
    const ids = new Set(gone.map((m) => m.id))
    const next = nextAfter(new Set(threads.filter((t) => t.messages.every((m) => ids.has(m.id)))))
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    setConversation((c) => c && { ...c, messages: c.messages.filter((m) => !ids.has(m.id)) })
    if (next) selectThread(next)
    setChecked(new Set())
    uncountDrafts(gone.filter((m) => roleOf(m.accountId, m.folder) === 'drafts'))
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
    try {
      await request
    } catch (e) {
      notify((e as Error).message)
      reload()
    }
    refreshUnread()
  }

  function uncountDrafts(gone: Summary[]) {
    const answers = (d: DraftReply, m: Summary) => d.threadId === m.threadId && d.ids.join() === m.parents.join()
    setDraftCounts((counts) => gone.reduce((c, m) => ({ ...c, [m.accountId]: Math.max(0, (c[m.accountId] ?? 0) - 1) }), counts))
    setDraftReplies((replies) =>
      gone.reduce((r, m) => {
        const list = r[m.accountId] ?? []
        const at = list.findIndex((d) => answers(d, m))
        return at < 0 ? r : { ...r, [m.accountId]: list.filter((_, i) => i !== at) }
      }, replies),
    )
  }

  const readOnly = (list: Thread[]) => {
    const folder = list.map(folderOf).find((f) => !mayIn(f, 'move'))
    notify(t('You may read mail in {folder}, but not move or delete it.', { folder: folder ? folderName(folder) : '' }))
  }

  async function move(list: Thread[], to: Destination, done: string, undoneBy?: (undo: Undo) => void) {
    if (!list.length) return
    if (!mayMove(list) && !(typeof to === 'object' && 'until' in to && snoozesHere(list))) return readOnly(list)
    if (asksFirst(list, ...moveQuestion(list, to), () => move(list, to, done, undoneBy))) return
    const gone = list.flatMap((t) => t.messages)
    // On Gmail, Done in a label, Starred or Important only removes the conversation from the inbox.
    const staying = to === 'archive' ? list.filter(leavesInboxOnly) : []
    const ids = new Set(gone.filter((m) => !staying.some((t) => t.messages.includes(m))).map((m) => m.id))
    const next = nextAfter(new Set(list))
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    if (alone && list.some((t) => t.id === openThread?.id)) close()
    else selectThread(next)
    setChecked(new Set())
    const movedFrom = viewKey
    const snoozing = typeof to === 'object' && 'until' in to
    const muting = typeof to === 'object' && 'mute' in to
    const mailingList = muting && to.list ? { accountId: list[0].accountId, id: to.list.id, name: to.list.name } : undefined
    const request = snoozing
      ? call('POST /api/snooze', { threads: list.map(conversationOf), at: to.until.toISOString() })
      : muting
        ? call('POST /api/mute', { threads: list.map((t) => ({ ...conversationOf(t), subject: t.subject })), list: mailingList })
            .then((r) => (mailingList && latest.current.refresh(), r))
            .finally(refreshMuted)
        : call('POST /api/move', { items: gone.map(itemOf), conversations: list.map(conversationOf), to, ...(to === 'trash' && list.some(goesForGood) && { forGood: true }) })
    hold(ids, null, request)
    const final = to === 'trash' && list.every(goesForGood)
    const undo: Undo = {
      run: async () => {
        const { undo } = await request
        if (muting) await call('POST /api/unmute', mailingList ? { list: mailingList } : { threads: list.map(conversationOf) }).finally(refreshMuted)
        if (!undo.length) return notify(t('That can’t be undone.'))
        const { restored } = await call('POST /api/restore', { moves: undo })
        const back = restored.flatMap((r) => {
          const m = gone.find((g) => g.accountId === r.accountId && g.folder === r.folder && g.uid === r.was)
          return m && r.uid ? [{ ...m, uid: r.uid, id: listedId({ ...m, uid: r.uid }) }] : []
        })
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
    if (final) notify(done)
    else if (undoneBy) undoneBy(undo)
    else (remember(undo), notify(done, true))
    try {
      await request
      if (snoozing && list.some((t) => !folders[t.accountId]?.some((f) => f.role === 'snoozed'))) refreshFolders().catch(() => {})
    } catch (e) {
      notify((e as Error).message)
      reload()
    }
    refreshUnread()
  }

  async function flag(list: Summary[], name: 'seen' | 'starred', value: boolean, done?: string) {
    const allowed = list.filter((m) => mayIn(folderOf(m), name === 'seen' ? 'seen' : 'flag'))
    if (done && allowed.length < list.length) {
      const folder = list.map(folderOf).find((f) => !mayIn(f, name === 'seen' ? 'seen' : 'flag'))
      return notify(name === 'seen' ? t('You may not mark mail read or unread in {folder}.', { folder: folder ? folderName(folder) : '' }) : t('You may not star mail in {folder}.', { folder: folder ? folderName(folder) : '' }))
    }
    list = allowed
    if (!list.length) return
    const before = list.filter((m) => m[name] !== value)
    const apply = async (ms: Summary[], to: boolean) => {
      const ids = new Set(ms.map((m) => m.id))
      if (name === 'seen') for (const m of ms) if (m.seen !== to && folderOf(m)?.role === 'inbox') countUnread(m.accountId, to ? -1 : 1)
      setMessages((all) => all.map((m) => (ids.has(m.id) ? { ...m, [name]: to } : m)))
      const request = call('POST /api/flag', { items: ms.map(itemOf), flag: name, value: to })
      hold(ids, (m) => ({ ...m, [name]: to }), request)
      let set = true
      try {
        await request
      } catch (e) {
        notify((e as Error).message)
        reload()
        set = false
      }
      if (name === 'seen') refreshUnread()
      return set
    }
    let undo: Undo | null = null
    if (done) {
      undo = { run: () => (apply(before, !value), notify(t('Undone'))) }
      remember(undo)
      notify(done, true)
    }
    if (!(await apply(list, value)) && undo) forget(undo)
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
    const when = settings.markRead ?? 'open'
    if (when === 'open') flag([summary], 'seen', true)
    else if (when === 'later') readLater.current.push(setTimeout(() => flag([summary], 'seen', true), 3000))
  }

  function star(list: Thread[]) {
    if (!list.length) return
    const on = list.some((t) => !t.starred)
    const n = many(list)
    if (asksFirst(list, on ? tn(list.length, 'Star {n} conversation?', 'Star {n} conversations?', { n }) : tn(list.length, 'Unstar {n} conversation?', 'Unstar {n} conversations?', { n }), on ? t('Star') : t('Unstar'), () => star(list))) return
    const affected = on ? list.filter((t) => !t.starred).map((t) => t.latest) : list.flatMap((t) => t.messages.filter((m) => m.starred))
    flag(affected, 'starred', on, on ? tn(list.length, 'Starred', '{n} starred') : tn(list.length, 'Unstarred', '{n} unstarred'))
  }

  function toggleRead(list: Thread[]) {
    if (!list.length) return
    const on = list.some((t) => !t.seen)
    const n = many(list)
    if (asksFirst(list, on ? tn(list.length, 'Mark {n} conversation read?', 'Mark {n} conversations read?', { n }) : tn(list.length, 'Mark {n} conversation unread?', 'Mark {n} conversations unread?', { n }), on ? t('Mark read') : t('Mark unread'), () => toggleRead(list))) return
    const affected = on ? list.flatMap((t) => t.messages.filter((m) => !m.seen)) : list.map((t) => t.latest)
    if (!on && list.some((t) => t.id === openThread?.id)) close()
    setChecked(new Set())
    flag(affected, 'seen', on, on ? tn(list.length, 'Marked read', '{n} marked read') : tn(list.length, 'Marked unread', '{n} marked unread'))
  }

  function markDone(list: Thread[], undoneBy?: (undo: Undo) => void) {
    if (list.length && list.every(isDraft)) return notify(t('Drafts aren’t marked done: send them or delete them.'))
    if (list.length && !list.some(isFeed) && !mayMove(list)) return readOnly(list)
    if (list.length && list.every(isDoneless)) return notify(list.every(isDone) ? t('That’s done already.') : t('Mail in Sent, All Mail, Spam or Trash isn’t marked done.'))
    if (asksFirst(list, ...moveQuestion(list, 'archive'), () => markDone(list, undoneBy))) return
    list = list.filter((t) => !isDoneless(t))
    if (!list.some(isFeed)) return move(list, 'archive', tn(list.length, 'Marked done', '{n} marked done'), undoneBy)
    setChecked(new Set())
    flag(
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
    call('POST /api/unmute', { threads: list.map(conversationOf) })
      .then(() => notify(tn(list.length, 'Unmuted', '{n} unmuted')))
      .catch((e) => notify(e.message))
      .finally(refreshMuted)
  }

  const mailingListOf = (thread: Thread) => newestWith(thread, (m) => bodies.ready(m)?.list)

  function toggleMuteList(thread: Thread) {
    const list = mailingListOf(thread)
    if (!list) return notify(t('This conversation didn’t come through a mailing list.'))
    if (isShared([thread])) return notify(t('Mail others share with you can’t be muted.'))
    if (!isListMuted(thread.accountId, list)) return move([thread], { mute: true, list }, t('Muted {list} and marked its mail done', { list: list.name }))
    call('POST /api/unmute', { list: { accountId: thread.accountId, id: list.id } })
      .then(() => notify(t('Unmuted {list}', { list: list.name })))
      .catch((e) => notify(e.message))
      .finally(refreshMuted)
  }

  const muteListLabel = (thread: Thread) => {
    const list = mailingListOf(thread)
    return list && isListMuted(thread.accountId, list) ? named('Unmute {list}', { list: list.name }) : named('Mute the list {list}', { list: list?.name ?? '' })
  }

  function openPage(url: string, behind = settings.feedsBehind === true) {
    if (!canOpen.open) return browse(url)
    call('POST /api/open', { url, behind }).catch((e) => notify(e.message))
  }

  const actionOf = (thread: Thread) => newestWith(thread, (m) => m.action?.url ?? bodies.ready(m)?.action?.url)

  const opensPage = (thread: Thread) => Boolean(thread.latest.link || actionOf(thread))

  function openInBrowser(list: Thread[]) {
    const actions = list.filter((thread) => !isFeed(thread)).map(actionOf).filter((url): url is string => Boolean(url))
    const links = list.map((t) => t.latest.external ?? t.latest.link).filter((link): link is string => Boolean(link))
    if (!links.length && !actions.length) return notify(list.some(isFeed) ? t('This item links to no page.') : t('This message points to no page.'))
    const openAction = async (url: string) => {
      if (settings.linkSafety && (await call('POST /api/link-safety/check', { url })).length) {
        notify(t('This link is listed as phishing. Open the message to review its warning.'))
        return
      }
      openPage(url, false)
    }
    actions.forEach((url) => void openAction(url).catch((error) => notify(error.message)))
    links.forEach((url) => openPage(url))
    if (links.length && canOpen.open && settings.feedsBehind) notify(links.length > 1 ? t('Opened {n} pages behind Dispatch', { n: links.length }) : t('Opened {site} behind Dispatch', { site: shownHost(links[0]) }))
  }

  function spam(list: Thread[]) {
    if (feedsCannot(list, t('Feed items can’t be marked spam.'), notify)) return
    if (viewRole === 'spam') move(list, 'inbox', tn(list.length, 'Moved to Inbox', '{n} moved to Inbox'))
    else move(list, 'spam', tn(list.length, 'Marked spam', '{n} marked spam'))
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
      if (asksFirst(list, ...moveQuestion(list, { until: at }), () => pick(at))) return
      setChecked(new Set())
      call('POST /api/snooze', { threads: list.map(conversationOf), at: at.toISOString() })
        .then(() => notify(done))
        .catch((e) => notify(e.message))
    }
    setOverlay({ name: 'when', title: t('Snooze until'), choices: snoozeChoices(), onPick: pick })
  }

  function wakeOf(t: Thread) {
    const inThread = (m: { uid?: number | null; messageId: string | null }) => t.messages.some((s) => s.uid === m.uid || (m.messageId && s.messageId === m.messageId))
    const job = scheduled.snoozed.find((j) => j.accountId === t.accountId && j.folder === t.folder && j.messages.some(inThread))
    return job && describe(new Date(job.at))
  }

  async function unsubscribe(list: Thread[]) {
    if (!list.length) return
    if (list.some(isFeed)) return unfollow([...new Set(list.filter(isFeed).map((t) => t.latest.feed).filter((id): id is string => Boolean(id)))])
    if (asksFirst(list, tn(list.length, 'Unsubscribe from {n} conversation?', 'Unsubscribe from {n} conversations?', { n: many(list) }), t('Unsubscribe'), () => unsubscribe(list))) return
    notify(t('Unsubscribing…'), false, 15_000)
    const results = await Promise.all(
      list.map(async (thread): Promise<Unsubscribed> => {
        const theirs = thread.messages.filter((m) => !m.draft && !isOwn(m.from))
        const m = theirs.findLast((m) => bodies.ready(m)?.unsubscribe) ?? theirs.at(-1) ?? thread.latest
        const sender = displayName(m.from)
        try {
          return { thread, sender, ...(await call('POST /api/unsubscribe', itemOf(m))) }
        } catch (e) {
          return { thread, sender, how: 'failed', error: (e as Error).message }
        }
      }),
    )
    for (const r of results) if (r.how === 'page' && r.url) openPage(r.url, false)
    const done = results.filter((r) => r.how !== 'none' && r.how !== 'failed')
    const left = results.length - done.length
    const [one] = results
    if (results.length > 1) {
      if (!done.length) return notify(t('None of the {n} could be unsubscribed from', { n: left }), false, 6000)
      return move(
        done.map((r) => r.thread),
        'archive',
        left
          ? tn(done.length, 'Unsubscribed from {n} and marked it done; {left} could not be unsubscribed from', 'Unsubscribed from {n} and marked them done; {left} could not be unsubscribed from', { left })
          : tn(done.length, 'Unsubscribed from {n} and marked it done', 'Unsubscribed from {n} and marked them done'),
      )
    }
    if (one.how === 'failed') return notify(t('Couldn’t unsubscribe: {error}', { error: one.error ?? '' }), false, 6000)
    if (one.how === 'none') return notify(t('{sender} offers no way to unsubscribe', { sender: one.sender }), false, 6000)
    const vars = { sender: one.sender }
    move(
      [one.thread],
      'archive',
      one.how === 'page'
        ? t('Opened {sender}’s unsubscribe page, marked done', vars)
        : one.how === 'mail'
          ? t('Unsubscribed from {sender} by mail, marked done', vars)
          : t('Unsubscribed from {sender}, marked done', vars),
    )
  }

  function chooseFolder(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be moved to a folder.'), notify)) return
    if (!mayMove(list)) return readOnly(list)
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify(t('Pick conversations from one account to move them to a folder.'))
    const [accountId] = accountIds
    const here = new Set(list.map((t) => t.folder))
    const own = folders[accountId] ?? []
    const commands = own
      .filter((f) => !here.has(f.path) && takesMail(f))
      .map((f) => ({ id: f.path, label: folderName(f), group: nameOf(accountId), run: () => move(list, { path: f.path }, tn(list.length, 'Moved to {folder}', '{n} moved to {folder}', { folder: folderName(f) })) }))
    const account = accounts!.find((a) => a.id === accountId)!
    function typed(name: string) {
      if (own.some((f) => [f.name, f.path, folderName(f)].some((n) => sameName(n, name)))) return null
      return (
        folderRefuses(account, own, name, null) ?? {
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

  const { shownLabels, chooseLabels, labelAs, labelMenu } = useLabels({ labelsOf, asksFirst, nextAfter })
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
    triage: { isDoneless, markDone, star, toggleRead, remove, move, chooseFolder, chooseLabels, snooze, unsubscribe, isMuted, toggleMute, spam, openInBrowser, opensPage, mailingListOf, toggleMuteList, muteListLabel, mayMove, mayMark, isShared, snoozesHere, hasLabels, goesForGood },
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
    spam,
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
    doable: (thread: Thread) => onConversations('done', [thread], acting).available,
  }
}

export type Acting = ReturnType<typeof useTriage>['acting']
