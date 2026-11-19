import { useEffect, useRef, useState } from 'react'
import { call, displayName, itemOf } from '../api'
import { folderName, mayIn } from '../mail/folders'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { isFeed, threadFacts } from '../mail/threadFacts'
import { conversationOf, many, newestFirst, type Thread } from '../mail/threads'
import { describe, snoozeChoices, timeInSentence } from '../times'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { Undo } from './shared'
import { shownHost } from '../../../server/net/hosts.ts'
import { useLabels } from './useLabels'
import { useMailDrag } from './useMailDrag'
import type { Answer } from '../../../server/api/routes.js'
import type { DraftReply, MailingList, Summary } from '../../../server/api/mail.js'
import { deletesForGood } from '../../../server/mail/foldernames.ts'
import { folderRefuses } from './folders'

/** Where `move` sends conversations: a folder by role or path, Snoozed until a time, or Done and muted. */
export type Destination = 'archive' | 'trash' | 'spam' | 'inbox' | { path: string } | { until: Date } | { mute: true; list?: MailingList }
type Unsubscribed = { thread: Thread; sender: string; how: Answer<'POST /api/unsubscribe'>['how'] | 'failed'; url?: string; error?: string }

/**
 * Actions on conversations (keys, toolbar, context menu, drag): done, delete, move, label, star, read, mute, snooze and
 * unsubscribe. Each applies to the UI at once, is then sent to the server, and can be undone with Z. They act on the
 * list App keeps: `threads`, the one at `index`, the `checked` ones, and the open one with its whole `openConversation`.
 */
export function useTriage({
  open,
  taskFrom,
  unfollow,
}: {
  /** Opens the conversation at an index in the list. */
  open: (i: number) => void
  /** T: makes a task from a conversation, when Tasks are on. */
  taskFrom?: (thread: Thread, markDone: (list: Thread[]) => void) => void
  unfollow: (ids: string[]) => void
}) {
  const { accounts, settings, notify, k, bodies, folders, refreshFolders, refreshUnread, countUnread, setDraftCounts, setDraftReplies, refreshMuted, muted, draftReplies, scheduled, isOwn, roleOf, nameOf, desktop } = useData()
  const { setOverlay, remember, forget } = useScreen()
  const { viewRole, viewKey, latestView } = useView()
  // `bulk`: every conversation of the view or search, selected with ⌘A; actions on it ask for confirmation first.
  const { latestLoad, load, hold, threads, all: bulk, index, checked, setChecked, setMessages, setSelectedId, setConversation, openThread, alone, close } = useList()
  const facts = threadFacts({ folders, accounts, viewRole, draftReplies, muted, isOwn })
  const { folderOf, mayMove, mayMark, isShared, snoozesHere, isGmail, leavesInboxOnly, isDrafts, isDraft, isDone, isDoneless, isMuted, isListMuted } = facts
  /** Desktop capabilities: opening pages (behind Dispatch where asked) and saving mail dragged out to the Finder. */
  const canOpen = desktop
  // The list an action was just confirmed for; it then runs without asking again.
  const asked = useRef<Thread[] | null>(null)
  /** Whether `list` is the ⌘A selection of everything, which needs confirmation first; `run` executes once confirmed. */
  function asksFirst(list: Thread[], title: string, confirm: string, run: () => void) {
    if (!bulk || list !== bulk) return false
    if (asked.current === list) {
      asked.current = null
      return false
    }
    setOverlay({ name: 'confirm-bulk', title, confirm, run: () => ((asked.current = list), run()) })
    return true
  }
  /** Confirmation title and button label for moving everything ⌘A selected to `to`. */
  function moveQuestion(list: Thread[], to: Destination): [string, string] {
    const n = many(list)
    const count = list.length
    if (typeof to === 'object' && 'until' in to) return [tn(count, 'Snooze {n} conversation until {time}?', 'Snooze {n} conversations until {time}?', { n, time: timeInSentence(to.until) }), t('Snooze')]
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
  // The current list, for actions that waited on the server while the user moved on.
  const listNow = useRef({ threads, index })
  listNow.current = { threads, index }
  /** The conversation that takes the place of those leaving, in the list and the reader: the next one below, else the one above. */
  function nextAfter(leaving: Set<Thread>) {
    const { threads, index: at } = listNow.current
    const ids = new Set([...leaving].map((t) => t.id))
    const stays = (t: Thread) => !ids.has(t.id)
    const here = threads[at]
    return !here || stays(here) ? here : (threads.slice(at + 1).find(stays) ?? threads.slice(0, at).findLast(stays))
  }

  /** Deletes conversations to Trash (Undo restores them). Mail already in Trash or Spam is deleted for good, which can't be undone, so that asks first. */
  function remove(list: Thread[], done: string) {
    if (!list.length) return
    if (list.every(isDrafts)) return asksFirst(list, ...moveQuestion(list, 'trash'), () => remove(list, done)) || discardDrafts(list.flatMap((t) => t.messages))
    const doomed = list.filter(goesForGood)
    if (!doomed.length) return move(list, 'trash', done)
    const from = doomed.every((t) => roleOf(t.accountId, t.folder) === 'spam') ? 'spam' : 'trash'
    setOverlay({ name: 'delete-for-good', threads: list, messages: doomed.reduce((n, t) => n + t.messages.length, 0), from })
  }

  /** Whether Delete removes the conversation permanently because it is in Trash or Spam. */
  const goesForGood = (thread: Thread) => deletesForGood(roleOf(thread.accountId, thread.folder))

  /** Deletes drafts permanently (like Gmail's discard) rather than to Trash. Undo saves them to Drafts again. */
  async function discardDrafts(gone: Summary[]) {
    const ids = new Set(gone.map((m) => m.id))
    const next = nextAfter(new Set(threads.filter((t) => t.messages.every((m) => ids.has(m.id)))))
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    setConversation((c) => c && { ...c, messages: c.messages.filter((m) => !ids.has(m.id)) })
    if (next) setSelectedId(next.latest.id)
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
        if (viewRole === 'drafts') latestLoad.current('merge')
        refreshUnread()
      },
    })
    notify(tn(gone.length, 'Draft deleted', '{n} drafts deleted'), true)
    try {
      await request
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    refreshUnread()
  }

  /** Immediately drops deleted drafts from the Drafts count and from the conversations they reply to, until the server's count arrives. */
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

  /** Tells the user that mail in a shared folder can't be moved or deleted. */
  const readOnly = (list: Thread[]) => {
    const folder = list.map(folderOf).find((f) => !mayIn(f, 'move'))
    notify(t('You may read mail in {folder}, but not move or delete it.', { folder: folder ? folderName(folder) : '' }))
  }

  /**
   * Moves conversations out of the list; Z puts them back. With `undoneBy`, the undo is handed to that callback
   * instead of Z and no toast is shown (used when they leave with a sent message).
   */
  async function move(list: Thread[], to: Destination, done: string, undoneBy?: (undo: Undo) => void) {
    if (!list.length) return
    // Snoozing only affects the user's own view; other moves are refused for mail in read-only shared folders.
    if (!mayMove(list) && !(typeof to === 'object' && 'until' in to && snoozesHere(list))) return readOnly(list)
    if (asksFirst(list, ...moveQuestion(list, to), () => move(list, to, done, undoneBy))) return
    const gone = list.flatMap((t) => t.messages)
    // On Gmail, Done in a label, Starred or Important only removes the conversation from the inbox; it stays in that list.
    const staying = to === 'archive' ? list.filter(leavesInboxOnly) : []
    const ids = new Set(gone.filter((m) => !staying.some((t) => t.messages.includes(m))).map((m) => m.id))
    const next = nextAfter(new Set(list))
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    if (alone && list.some((t) => t.id === openThread?.id)) close()
    else setSelectedId(next?.latest.id ?? null)
    setChecked(new Set())
    const movedFrom = viewKey
    const snoozing = typeof to === 'object' && 'until' in to
    const muting = typeof to === 'object' && 'mute' in to
    // Muting a mailing list also mutes the rest of its mail in the inbox, so the list is reloaded without it.
    const mailingList = muting && to.list ? { accountId: list[0].accountId, id: to.list.id, name: to.list.name } : undefined
    const request = snoozing
      ? call('POST /api/snooze', { threads: list.map(conversationOf), at: to.until.toISOString() })
      : muting
        ? call('POST /api/mute', { threads: list.map((t) => ({ ...conversationOf(t), subject: t.subject })), list: mailingList })
            .then((r) => (mailingList && latestLoad.current('merge'), r))
            .finally(refreshMuted)
        : call('POST /api/move', { items: gone.map(itemOf), conversations: list.map(conversationOf), to })
    // Hold the moved messages out of the list: a mail announcement meanwhile would reload it from a server that hasn't moved them yet.
    hold(ids, null, request)
    // Deleting from Trash or Spam is permanent: nothing to undo.
    const final = to === 'trash' && list.every(goesForGood)
    const undo: Undo = {
      run: async () => {
        const { undo } = await request
        if (muting) await call('POST /api/unmute', mailingList ? { list: mailingList } : { threads: list.map(conversationOf) }).finally(refreshMuted)
        if (!undo.length) return notify(t('That can’t be undone.'))
        const { restored } = await call('POST /api/restore', { moves: undo })
        const back = restored.flatMap((r) => {
          const m = gone.find((g) => g.accountId === r.accountId && g.folder === r.folder && g.uid === r.was)
          return m && r.uid ? [{ ...m, uid: r.uid, id: `${m.accountId}:${m.folder}:${r.uid}` }] : []
        })
        // Put them back into the list they came from, selected, if it is still shown.
        if (latestView.current === movedFrom) {
          setMessages((ms) => [...ms.filter((m) => !back.some((b) => b.id === m.id)), ...back].sort(newestFirst))
          if (back[0]) setSelectedId(back[0].id)
          else if (staying[0]) setSelectedId(staying[0].latest.id)
          if (back.length < restored.length) latestLoad.current('merge')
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
      // The first snooze creates the account's Snoozed folder, which G H and the palette then offer.
      if (snoozing && list.some((t) => !folders[t.accountId]?.some((f) => f.role === 'snoozed'))) refreshFolders().catch(() => {})
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    refreshUnread()
  }

  /** Sets a flag on messages in the list at once, then on the server; Z restores each previous value. */
  async function flag(list: Summary[], name: 'seen' | 'starred', value: boolean, done?: string) {
    // In shared folders only what the owner allows: explain when the user asked for it (`done` set), else silently skip.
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
        load()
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
    // If the server refused, the list reverts and there is nothing to undo.
    if (!(await apply(list, value)) && undo) forget(undo)
  }

  // Timers that mark mail read after three seconds open (Settings → General); leaving sooner cancels them.
  const readLater = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(
    () => () => {
      readLater.current.forEach(clearTimeout)
      readLater.current = []
    },
    [openThread?.id],
  )
  /** Marks a message read as the reader shows it: then, three seconds later, or never, as Settings → General says. */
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
    // Starring stars each conversation's newest message; unstarring clears every starred message in them.
    const affected = on ? list.filter((t) => !t.starred).map((t) => t.latest) : list.flatMap((t) => t.messages.filter((m) => m.starred))
    flag(affected, 'starred', on, on ? tn(list.length, 'Starred', '{n} starred') : tn(list.length, 'Unstarred', '{n} unstarred'))
  }

  function toggleRead(list: Thread[]) {
    if (!list.length) return
    const on = list.some((t) => !t.seen)
    const n = many(list)
    if (asksFirst(list, on ? tn(list.length, 'Mark {n} conversation read?', 'Mark {n} conversations read?', { n }) : tn(list.length, 'Mark {n} conversation unread?', 'Mark {n} conversations unread?', { n }), on ? t('Mark read') : t('Mark unread'), () => toggleRead(list))) return
    // Marking unread marks the newest message and closes the reader, which would otherwise mark it read again.
    const affected = on ? list.flatMap((t) => t.messages.filter((m) => !m.seen)) : list.map((t) => t.latest)
    if (!on && list.some((t) => t.id === openThread?.id)) close()
    setChecked(new Set())
    flag(affected, 'seen', on, on ? tn(list.length, 'Marked read', '{n} marked read') : tn(list.length, 'Marked unread', '{n} marked unread'))
  }

  /** E: marks conversations done. Feed items are only marked read and stay in their feed. `undoneBy` works as in `move`. */
  function markDone(list: Thread[], undoneBy?: (undo: Undo) => void) {
    // Drafts are sent or deleted; moving one out of Drafts would hide it.
    if (list.length && list.every(isDraft)) return notify(t('Drafts aren’t marked done: send them or delete them.'))
    if (list.length && !list.some(isFeed) && !mayMove(list)) return readOnly(list)
    // Mail in Done is already done, sent mail is done as it goes, and Spam or Trash mail is on its way out.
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

  /** ⇧M: mutes conversations (marks them done, and later replies go straight to Done), or unmutes muted ones. */
  function toggleMute(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be muted.'))) return
    if (isShared(list)) return notify(t('Mail others share with you can’t be muted.'))
    if (!list.every(isMuted)) return move(list, { mute: true }, tn(list.length, 'Muted and marked done', '{n} muted and marked done'))
    if (asksFirst(list, tn(list.length, 'Unmute {n} conversation?', 'Unmute {n} conversations?', { n: many(list) }), t('Unmute'), () => toggleMute(list))) return
    setChecked(new Set())
    call('POST /api/unmute', { threads: list.map(conversationOf) })
      .then(() => notify(tn(list.length, 'Unmuted', '{n} unmuted')))
      .catch((e) => notify(e.message))
      .finally(refreshMuted)
  }

  /** The mailing list a conversation came through, from the newest message whose body has been fetched. */
  const mailingListOf = (thread: Thread) =>
    [...thread.messages]
      .reverse()
      .map((m) => bodies.ready(m)?.list)
      .find(Boolean)

  /** Mutes the mailing list a conversation came through: it and the list's other inbox mail are marked done, and later mail goes to Done, read. Unmutes a muted list. */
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

  /** Opens a page in the browser; in the desktop app it can open behind Dispatch (Settings → Views, for feed pages). */
  function openPage(url: string, behind = settings.feedsBehind === true) {
    if (!canOpen.open) return void window.open(url, '_blank', 'noopener,noreferrer')
    call('POST /api/open', { url, behind }).catch((e) => notify(e.message))
  }

  /** ⇧O: opens the pages feed items are about, behind Dispatch when set. For mail, opens the sender's page that the newest message's action button points to (from the list or fetched bodies). */
  function openInBrowser(list: Thread[]) {
    const pages = (thread: Thread) => [...thread.messages].reverse().map((m) => m.action?.url ?? bodies.ready(m)?.action?.url).find(Boolean)
    const actions = list.filter((thread) => !isFeed(thread)).map(pages).filter((url): url is string => Boolean(url))
    // A post about an external page opens that page.
    const links = list.map((t) => t.latest.external ?? t.latest.link).filter((link): link is string => Boolean(link))
    if (!links.length && !actions.length) return notify(list.some(isFeed) ? t('This item links to no page.') : t('This message points to no page.'))
    const openAction = async (url: string) => {
      // A summary's action can outlive a feed update, so check the local phishing list before following it from the list.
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
    if (feedsCannot(list, t('Feed items can’t be marked spam.'))) return
    if (viewRole === 'spam') move(list, 'inbox', tn(list.length, 'Moved to Inbox', '{n} moved to Inbox'))
    else move(list, 'spam', tn(list.length, 'Marked spam', '{n} marked spam'))
  }

  /** Returns true, after notifying `saying`, when `list` contains feed items, which can't take the action. */
  function feedsCannot(list: Thread[], saying: string) {
    if (!list.some(isFeed)) return false
    notify(saying)
    return true
  }

  /** H: snoozes conversations until a picked or typed time; in Snoozed it changes when they wake. */
  function snooze(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be snoozed.'))) return
    if (list.some(goesForGood)) return notify(t('Mail in Spam or Trash isn’t snoozed.'))
    if (isShared(list) && !snoozesHere(list)) return notify(t('Pick mail of one kind to snooze: yours, or what others read too.'))
    const pick = (at: Date) => {
      // If others read it too, it stays put for them and only leaves this user's list until then.
      const done = snoozesHere(list)
        ? tn(list.length, 'Snoozed for you until {time}', '{n} snoozed for you until {time}', { time: timeInSentence(at) })
        : tn(list.length, 'Snoozed until {time}', '{n} snoozed until {time}', { time: timeInSentence(at) })
      if (viewRole !== 'snoozed') return move(list, { until: at }, done)
      if (asksFirst(list, ...moveQuestion(list, { until: at }), () => pick(at))) return
      setChecked(new Set())
      call('POST /api/snooze', { threads: list.map(conversationOf), at: at.toISOString() })
        .then(() => notify(done))
        .catch((e) => notify(e.message))
    }
    setOverlay({ name: 'when', title: t('Snooze until'), choices: snoozeChoices(), onPick: pick })
  }

  /** When a conversation in Snoozed comes back. */
  function wakeOf(t: Thread) {
    const inThread = (m: { uid?: number | null; messageId: string | null }) => t.messages.some((s) => s.uid === m.uid || (m.messageId && s.messageId === m.messageId))
    const job = scheduled.snoozed.find((j) => j.accountId === t.accountId && j.folder === t.folder && j.messages.some(inThread))
    return job && describe(new Date(job.at))
  }

  /** ⌘U: unsubscribes from the lists the conversations came through, using the best method each sender offers, and marks them done. */
  async function unsubscribe(list: Thread[]) {
    if (!list.length) return
    // Feed items unsubscribe from the feed, which asks for confirmation itself.
    if (list.some(isFeed)) return unfollow([...new Set(list.filter(isFeed).map((t) => t.latest.feed).filter((id): id is string => Boolean(id)))])
    if (asksFirst(list, tn(list.length, 'Unsubscribe from {n} conversation?', 'Unsubscribe from {n} conversations?', { n: many(list) }), t('Unsubscribe'), () => unsubscribe(list))) return
    notify(t('Unsubscribing…'), false, 15_000)
    const results = await Promise.all(
      list.map(async (thread): Promise<Unsubscribed> => {
        // The newest message (among fetched bodies) that offers a way out; a person's reply in a list conversation has none.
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
    // A sender that only offers a web page: open it in the browser.
    for (const r of results) if (r.how === 'page' && r.url) window.open(r.url, '_blank', 'noopener')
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

  const drag = useMailDrag({ mayMove, move })

  /** V: palette of the conversations' account's folders to move them to. */
  function chooseFolder(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be moved to a folder.'))) return
    if (!mayMove(list)) return readOnly(list)
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify(t('Pick conversations from one account to move them to a folder.'))
    const [accountId] = accountIds
    const here = new Set(list.map((t) => t.folder))
    const own = folders[accountId] ?? []
    // Snoozed is reserved for H: a conversation moved there by hand would have no wake time.
    const commands = own
      .filter((f) => !here.has(f.path) && f.role !== 'drafts' && f.role !== 'starred' && f.role !== 'snoozed' && mayIn(f, 'insert'))
      .map((f) => ({ id: f.path, label: folderName(f), group: nameOf(accountId), run: () => move(list, { path: f.path }, tn(list.length, 'Moved to {folder}', '{n} moved to {folder}', { folder: folderName(f) })) }))
    const account = accounts!.find((a) => a.id === accountId)!
    // An unused name creates that folder among the account's own and moves the conversations there.
    function typed(name: string) {
      if (own.some((f) => [f.name, f.path, folderName(f)].some((n) => n.toLowerCase() === name.toLowerCase()))) return null
      return (
        folderRefuses(account, own, name, null) ?? {
          id: 'new-folder',
          ...named('New folder {name}', { name }),
          group: nameOf(accountId),
          run: async () => {
            try {
              const { path } = await call('POST /api/folders', { accountId, name, parent: null })
              await refreshFolders()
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

  const { shownLabels, chooseLabels } = useLabels({ isGmail, asksFirst, nextAfter, feedsCannot })

  // ——— The list's context menu for a conversation: the key actions, on the one under the pointer. ———
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)

  /**
   * Right-click on a conversation: the menu acts on it, or on all checked ones if it is among them. Right-clicking an
   * unchecked row clears the checks and selects it (like the Finder).
   */
  function openRowMenu(i: number, x: number, y: number) {
    const row = threads[i]
    if (!row) return
    const list = checked.has(row.id) ? threads.filter((t) => checked.has(t.id)) : [row]
    if (!checked.has(row.id)) {
      setChecked(new Set())
      setSelectedId(row.latest.id)
    }
    setRowMenu({ x, y, items: rowCommands(i, list) })
  }

  function rowCommands(i: number, list: Thread[]): Command[] {
    const one = list.length === 1
    const mail = !list.some(isFeed)
    const group = (name: string) => ({ group: name })
    const unseen = list.some((t) => !t.seen)
    const unstarred = list.some((t) => !t.starred)
    const pages = list.some((thread) => thread.latest.link || thread.messages.some((m) => m.action ?? bodies.ready(m)?.action))
    const doneLabel = mail ? t('Done') : t('Mark read')
    // In another user's shared folder, only offer what its rights allow.
    const movable = mayMove(list)
    return [
      ...(one ? [{ id: 'row-open', label: t('Open'), ...group('open'), keys: k('open'), run: () => open(i) }] : []),
      ...(mayMark(list, 'seen') ? [{ id: 'row-read', label: unseen ? t('Mark read') : t('Mark unread'), ...group('mark'), keys: k('read'), run: () => toggleRead(list) }] : []),
      ...(mayMark(list, 'starred') ? [{ id: 'row-star', label: unstarred ? t('Star') : t('Unstar'), ...group('mark'), keys: k('star'), run: () => star(list) }] : []),
      ...(list.every(isDoneless) ? [] : [{ id: 'row-done', label: doneLabel, ...group('mark'), keys: k('done'), run: () => markDone(list) }]),
      ...(mail && !movable && snoozesHere(list) ? [{ id: 'row-snooze', label: t('Snooze for me…'), ...group('file'), keys: k('snooze'), run: () => snooze(list) }] : []),
      ...(mail && movable
        ? [
            { id: 'row-move', label: t('Move to folder…'), ...group('file'), keys: k('move'), run: () => chooseFolder(list) },
            ...(list.every((t) => isGmail(t.accountId)) ? [{ id: 'row-label', label: t('Label…'), ...group('file'), keys: k('label'), run: () => chooseLabels(list) }] : []),
            ...(list.some(goesForGood) ? [] : [{ id: 'row-snooze', label: snoozesHere(list) ? t('Snooze for me…') : t('Snooze…'), ...group('file'), keys: k('snooze'), run: () => snooze(list) }]),
            ...(isShared(list) ? [] : [{ id: 'row-mute', label: list.every(isMuted) ? t('Unmute') : t('Mute'), ...group('file'), keys: k('mute'), run: () => toggleMute(list) }]),
            ...(one && mailingListOf(list[0]) && !isShared(list)
              ? [{ id: 'row-mute-list', ...muteListLabel(list[0]), ...group('file'), run: () => toggleMuteList(list[0]) }]
              : []),
            ...(taskFrom && one ? [{ id: 'row-task', label: t('Task from this conversation'), ...group('file'), keys: k('task'), run: () => taskFrom(list[0], markDone) }] : []),
          ]
        : []),
      ...(pages ? [{ id: 'row-browser', label: t('Open in the browser'), ...group('other'), keys: k('browser'), run: () => openInBrowser(list) }] : []),
      ...(mail && movable ? [{ id: 'row-unsubscribe', label: t('Unsubscribe'), ...group('other'), keys: k('unsubscribe'), run: () => unsubscribe(list) }] : []),
      ...(mail && movable ? [{ id: 'row-spam', label: viewRole === 'spam' ? t('Not spam') : t('Mark as spam'), ...group('bad'), keys: k('spam'), danger: true, run: () => spam(list) }] : []),
      ...(movable ? [{ id: 'row-trash', label: t('Delete'), ...group('bad'), keys: k('delete'), run: () => remove(list, t('Deleted')) }] : []),
    ]
  }

  return {
    /** Marks `list` (the ⌘A selection) as confirmed, so its next action runs without asking again. */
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
    spam,
    snooze,
    wakeOf,
    unsubscribe,
    chooseFolder,
    shownLabels,
    chooseLabels,
    rowMenu,
    closeRowMenu: () => setRowMenu(null),
    openRowMenu,
    feedsCannot,
  }
}
