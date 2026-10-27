import { useRef, useState, type Dispatch, type DragEvent, type RefObject, type SetStateAction } from 'react'
import {
  api,
  call,
  displayName,
  emlUrl,
  FEEDS,
  itemOf,
  mboxOf,
  shownColor,
  type Answer,
  type DraftReply,
  type Folder,
  type MailingList,
  type Moved,
  type Muted,
  type Person,
  type Scheduled,
  type Summary,
} from '../api'
import type { Bodies } from '../mail/bodies'
import { folderName, GMAIL_OWN, mayIn } from '../mail/folders'
import { locale, t, tn } from '../i18n'
import { shown } from '../keys'
import { fileName } from '../mail/mailfiles'
import { named, type Command } from '../components/Palette'
import type { View } from '../mail/Sidebar'
import type { Thread } from '../mail/threads'
import { describe, snoozeChoices } from '../times'
import { conversationOf, idsOf, labelsOn, newestFirst, timeOf, type Shared, type Undo } from './shared'
import type { Hold } from './useMailList'
import { hostOf } from '../mail/reading'

/** A folder by its role, or by its path; or the Snoozed folder until a time; or Done, muted. */
export type Destination = 'archive' | 'trash' | 'spam' | 'inbox' | { path: string } | { until: Date } | { mute: true; list?: MailingList }
type Unsubscribed = { thread: Thread; sender: string; how: Answer<'POST /api/unsubscribe'>['how'] | 'failed'; url?: string; error?: string }
const isFeed = (t: Thread) => t.accountId === FEEDS

/**
 * What is done with conversations in the list and the reader, by the keys, the toolbar, the right-click menu and dragging:
 * done, deleted, moved, labelled, starred, read, muted, snoozed and unsubscribed from, each shown at once and then sent to
 * the server, with Z to undo it. They act on the list App keeps: `threads`, the one at `index`, those `checked`, and the
 * open one with its whole `openConversation`.
 */
export function useTriage({
  accounts,
  settings,
  notify,
  setOverlay,
  remember,
  k,
  folders,
  refreshFolders,
  refreshUnread,
  countUnread,
  setDraftCounts,
  setDraftReplies,
  refreshMuted,
  muted,
  draftReplies,
  scheduled,
  view,
  viewRole,
  viewKey,
  latestView,
  latestLoad,
  load,
  hold,
  threads,
  bulk,
  index,
  checked,
  setChecked,
  setMessages,
  setSelectedId,
  setConversation,
  setReading,
  openThread,
  openConversation,
  isOwn,
  roleOf,
  nameOf,
  bodies,
  canOpen,
  open,
  taskFrom,
  unfollow,
}: Shared & {
  folders: Record<string, Folder[]>
  refreshFolders: () => Promise<Record<string, Folder[]>>
  refreshUnread: () => void
  /** Changes an account's unread count in the sidebar at once, by `by`, until the server's count comes. */
  countUnread: (accountId: string, by: number) => void
  /** What each account has in Drafts, and the conversations those drafts answer, as the sidebar and the list show them. */
  setDraftCounts: Dispatch<SetStateAction<Record<string, number>>>
  setDraftReplies: Dispatch<SetStateAction<Record<string, DraftReply[]>>>
  refreshMuted: () => void
  muted: Muted[]
  draftReplies: Record<string, DraftReply[]>
  scheduled: Scheduled
  view: View
  viewRole: string | null
  viewKey: string
  /** The view shown now, and what loads it, for an undo that comes after the screen has changed. */
  latestView: RefObject<string>
  latestLoad: RefObject<(mode?: 'replace' | 'more' | 'merge') => Promise<void>>
  load: () => void
  /** Keeps what is done to messages as the list loads, until the server has done it. */
  hold: Hold
  threads: Thread[]
  /** Every conversation of the view or search, picked with ⌘A: what an action on it asks about first. */
  bulk: Thread[] | null
  index: number
  checked: Set<string>
  setChecked: Dispatch<SetStateAction<Set<string>>>
  setMessages: Dispatch<SetStateAction<Summary[]>>
  setSelectedId: Dispatch<SetStateAction<string | null>>
  setConversation: Dispatch<SetStateAction<{ threadId: string; messages: Summary[] } | null>>
  setReading: Dispatch<SetStateAction<boolean>>
  openThread: Thread | null
  openConversation: Summary[] | null
  isOwn: (p: Person) => boolean
  roleOf: (accountId: string, path: string) => string | null
  nameOf: (accountId?: string) => string
  bodies: Bodies
  /** Whether the Mac app opens pages, behind Dispatch where asked, and saves mail dragged out to the Finder by this key. */
  canOpen: { open: boolean; filesKey?: string }
  /** Opens the conversation at a place in the list. */
  open: (i: number) => void
  /** T: a task from a conversation, where Tasks are on. */
  taskFrom?: (thread: Thread) => void
  unfollow: (ids: string[]) => void
}) {
  // The list an action was just confirmed for, which it then acts on without asking again.
  const asked = useRef<Thread[] | null>(null)
  /** Whether `list` is everything ⌘A picked, which is asked about first: `run` does it once confirmed. */
  function asksFirst(list: Thread[], title: string, confirm: string, run: () => void) {
    if (!bulk || list !== bulk) return false
    if (asked.current === list) {
      asked.current = null
      return false
    }
    setOverlay({ name: 'confirm-bulk', title, confirm, run: () => ((asked.current = list), run()) })
    return true
  }
  /** How many conversations, as the question says it. */
  const many = (list: Thread[]) => list.length.toLocaleString(locale())
  /** What is asked, and the button that answers it, before moving everything ⌘A picked to `to`. */
  function moveQuestion(list: Thread[], to: Destination): [string, string] {
    const n = many(list)
    const count = list.length
    if (typeof to === 'object' && 'until' in to) return [tn(count, 'Snooze {n} conversation until {time}?', 'Snooze {n} conversations until {time}?', { n, time: timeOf(to.until) }), t('Snooze')]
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
  /** The conversation that takes the place of those leaving the list, in the list and in the reader: the next below, or else above. */
  function nextAfter(leaving: Set<Thread>) {
    const at = index
    return leaving.has(threads[at]) ? (threads.slice(at + 1).find((t) => !leaving.has(t)) ?? threads.slice(0, at).findLast((t) => !leaving.has(t))) : threads[at]
  }

  /**
   * Deletes conversations: to Trash, from where Undo brings them back. What is in Trash already goes for good, which
   * can't be undone, so that is asked first.
   */
  function remove(list: Thread[], done: string) {
    if (!list.length) return
    if (list.every(isDrafts)) return asksFirst(list, ...moveQuestion(list, 'trash'), () => remove(list, done)) || discardDrafts(list.flatMap((t) => t.messages))
    const inTrash = list.filter((t) => roleOf(t.accountId, t.folder) === 'trash')
    if (!inTrash.length) return move(list, 'trash', done)
    setOverlay({ name: 'delete-for-good', threads: list, messages: inTrash.reduce((n, t) => n + t.messages.length, 0) })
  }

  /**
   * Deletes drafts, from Drafts or a conversation: for good, as Gmail discards them, not to Trash. Undo saves them to
   * Drafts again, as they were.
   */
  async function discardDrafts(gone: Summary[]) {
    const ids = new Set(gone.map((m) => m.id))
    const next = nextAfter(new Set(threads.filter((t) => t.messages.every((m) => ids.has(m.id)))))
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    setConversation((c) => c && { ...c, messages: c.messages.filter((m) => !ids.has(m.id)) })
    if (next) setSelectedId(next.latest.id)
    setChecked(new Set())
    uncountDrafts(gone.filter((m) => roleOf(m.accountId, m.folder) === 'drafts'))
    const request = api<{ undo: string | null }>('drafts/delete', { items: gone.map(itemOf) })
    hold(ids, null, request)
    remember({
      run: async () => {
        const { undo } = await request
        if (!undo) return notify(t('That can’t be undone.'))
        await api('drafts/undelete', { undo })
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

  /** Takes drafts deleted from Drafts out of its count and off the conversations they answer at once, until the server's count comes. */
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

  /** The folder a conversation or message is in, as its account lists it. */
  const folderOf = (m: { accountId: string; folder: string }) => folders[m.accountId]?.find((f) => f.path === m.folder)
  /** Whether mail in each may leave its folder: not where another user shares it to be read only. */
  const mayMove = (list: Thread[]) => list.every((t) => mayIn(folderOf(t), 'move'))
  /** Whether stars, or what was read, may change on each: not where another user shares it without letting the user. */
  const mayMark = (list: Thread[], name: 'seen' | 'starred') => list.every((t) => mayIn(folderOf(t), name === 'seen' ? 'seen' : 'flag'))
  /** Whether any of them is in a folder another user shares, whose mail is muted for no one: muting is the user's own. */
  const isShared = (list: Thread[]) => list.some((t) => folderOf(t)?.shared)
  /** Whether others read each of them too, in a shared mailbox or a folder another user shares: snoozing it is for the user alone. */
  const snoozesHere = (list: Thread[]) => list.length > 0 && list.every((t) => Boolean(folderOf(t)?.shared) || Boolean(accounts?.find((a) => a.id === t.accountId)?.via))
  /** Says that mail in a folder another user shares can't leave it. */
  const readOnly = (list: Thread[]) => {
    const folder = list.map(folderOf).find((f) => !mayIn(f, 'move'))
    notify(t('You may read mail in {folder}, but not move or delete it.', { folder: folder ? folderName(folder) : '' }))
  }


  /**
   * Moves conversations out of the list, which Z puts back; with `undoneBy`, what puts them back is handed to it rather
   * than to Z, and nothing is said, as when they go with a message sent.
   */
  async function move(list: Thread[], to: Destination, done: string, undoneBy?: (undo: Undo) => void) {
    if (!list.length) return
    // Snoozed for the user alone, mail in a folder shared to be read moves nowhere.
    if (!mayMove(list) && !(typeof to === 'object' && 'until' in to && snoozesHere(list))) return readOnly(list)
    if (asksFirst(list, ...moveQuestion(list, to), () => move(list, to, done, undoneBy))) return
    const gone = list.flatMap((t) => t.messages)
    // Done on Gmail in a label, Starred or Important takes the conversation out of the inbox only: it stays in that list.
    const staying = to === 'archive' ? list.filter(leavesInboxOnly) : []
    const ids = new Set(gone.filter((m) => !staying.some((t) => t.messages.includes(m))).map((m) => m.id))
    const next = nextAfter(new Set(list))
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    setSelectedId(next?.latest.id ?? null)
    setChecked(new Set())
    const movedFrom = viewKey
    const snoozing = typeof to === 'object' && 'until' in to
    const muting = typeof to === 'object' && 'mute' in to
    // A muted mailing list takes the rest of its mail in the inbox with it, which the list then leaves out.
    const mailingList = muting && to.list ? { accountId: list[0].accountId, id: to.list.id, name: to.list.name } : undefined
    const request = snoozing
      ? api<{ undo: Moved[] }>('snooze', { threads: list.map(conversationOf), at: to.until.toISOString() })
      : muting
        ? call('POST /api/mute', { threads: list.map((t) => ({ ...conversationOf(t), subject: t.subject })), list: mailingList })
            .then((r) => (mailingList && latestLoad.current('merge'), r))
            .finally(refreshMuted)
        : call('POST /api/move', { items: gone.map(itemOf), conversations: list.map(conversationOf), to })
    // Mail announced meanwhile loads the list again, from a server that has not moved them yet.
    hold(ids, null, request)
    // What was in Trash and is deleted goes for good: there is nothing to undo.
    const final = to === 'trash' && list.every((t) => roleOf(t.accountId, t.folder) === 'trash')
    const undo: Undo = {
      run: async () => {
        const { undo } = await request
        if (muting) await call('POST /api/unmute', mailingList ? { list: mailingList } : { threads: list.map(conversationOf) }).finally(refreshMuted)
        if (!undo.length) return notify(t('That can’t be undone.'))
        const { restored } = await api<{ restored: { accountId: string; folder: string; was: number; uid: number | null }[] }>('restore', { moves: undo })
        const back = restored.flatMap((r) => {
          const m = gone.find((g) => g.accountId === r.accountId && g.folder === r.folder && g.uid === r.was)
          return m && r.uid ? [{ ...m, uid: r.uid, id: `${m.accountId}:${m.folder}:${r.uid}` }] : []
        })
        // Back in the list it was moved from, and selected, if that list is still showing.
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
      // The first snooze makes the account's Snoozed folder, which G H and the palette then go to.
      if (snoozing && list.some((t) => !folders[t.accountId]?.some((f) => f.role === 'snoozed'))) refreshFolders().catch(() => {})
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    refreshUnread()
  }

  /** Sets a flag on messages, in the list at once and then on the server, and lets Z set each back as it was. */
  async function flag(list: Summary[], name: 'seen' | 'starred', value: boolean, done?: string) {
    // In a folder another user shares, as far as they let the user: said when asked for, and left alone when only read.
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
      try {
        await request
      } catch (e) {
        notify((e as Error).message)
      }
      if (name === 'seen') refreshUnread()
    }
    if (done) {
      remember({ run: () => (apply(before, !value), notify(t('Undone'))) })
      notify(done, true)
    }
    await apply(list, value)
  }

  function star(list: Thread[]) {
    if (!list.length) return
    const on = list.some((t) => !t.starred)
    const n = many(list)
    if (asksFirst(list, on ? tn(list.length, 'Star {n} conversation?', 'Star {n} conversations?', { n }) : tn(list.length, 'Unstar {n} conversation?', 'Unstar {n} conversations?', { n }), on ? t('Star') : t('Unstar'), () => star(list))) return
    // Starring stars each conversation's newest message; unstarring clears every star in them.
    const affected = on ? list.filter((t) => !t.starred).map((t) => t.latest) : list.flatMap((t) => t.messages.filter((m) => m.starred))
    flag(affected, 'starred', on, on ? tn(list.length, 'Starred', '{n} starred') : tn(list.length, 'Unstarred', '{n} unstarred'))
  }

  function toggleRead(list: Thread[]) {
    if (!list.length) return
    const on = list.some((t) => !t.seen)
    const n = many(list)
    if (asksFirst(list, on ? tn(list.length, 'Mark {n} conversation read?', 'Mark {n} conversations read?', { n }) : tn(list.length, 'Mark {n} conversation unread?', 'Mark {n} conversations unread?', { n }), on ? t('Mark read') : t('Mark unread'), () => toggleRead(list))) return
    // Marking unread marks a conversation's newest message, and leaves the reader, as reading it would mark it read again.
    const affected = on ? list.flatMap((t) => t.messages.filter((m) => !m.seen)) : list.map((t) => t.latest)
    if (!on) setReading(false)
    setChecked(new Set())
    flag(affected, 'seen', on, on ? tn(list.length, 'Marked read', '{n} marked read') : tn(list.length, 'Marked unread', '{n} marked unread'))
  }

  /**
   * E: marks conversations done. Feed items are never done, only read, so it marks them read, and they stay in their feed.
   * `undoneBy` is as `move` has it.
   */
  function markDone(list: Thread[], undoneBy?: (undo: Undo) => void) {
    // A draft is sent or deleted; out of Drafts it would be lost from sight.
    if (list.length && list.every(isDraft)) return notify(t('Drafts aren’t marked done: send them or delete them.'))
    if (list.length && !list.some(isFeed) && !mayMove(list)) return readOnly(list)
    // Mail in Done is done already, sent mail is done as it goes, and mail in Spam or Trash is on its way out.
    if (list.length && list.every(isDoneless)) return notify(viewRole === 'archive' ? t('That’s done already.') : t('Mail in Sent, All mail, Spam or Trash isn’t marked done.'))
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

  /**
   * A conversation that Done takes out of the inbox and leaves where it is shown: on Gmail, where a folder is a label, one in a
   * label, Starred or Important. Snoozed mail is done by leaving Snoozed.
   */
  const leavesInboxOnly = (t: Thread) =>
    accounts?.find((a) => a.id === t.accountId)?.kind === 'google' && !['inbox', 'snoozed'].includes(roleOf(t.accountId, t.folder) ?? '') && t.folder !== 'INBOX'

  /** A conversation in Drafts, whose messages are drafts. */
  const isDrafts = (t: Thread) => roleOf(t.accountId, t.folder) === 'drafts'
  /** A draft, in Drafts or wherever it is found: sent or deleted, never marked done. */
  const isDraft = (t: Thread) => isDrafts(t) || t.messages.every((m) => m.draft)
  /**
   * A conversation never marked done: a draft, or one in Sent, All mail, Done, Spam or Trash. Gmail's Done is All Mail without the
   * inbox, so there the view says it, not the folder.
   */
  const isDoneless = (t: Thread) =>
    isDraft(t) || viewRole === 'archive' || viewRole === 'all' || ['sent', 'all', 'archive', 'spam', 'trash'].includes(roleOf(t.accountId, t.folder) ?? '') || (!isFeed(t) && !mayIn(folderOf(t), 'move'))

  /**
   * Whether the conversation has a draft, which the list shows beside who is in it: one of its messages, as in Gmail's
   * All Mail, or one of the account's drafts that answers it. One whose newest message is a draft says so in its names.
   */
  const hasDraft = (t: Thread) =>
    !isDrafts(t) &&
    !t.latest.draft &&
    (t.messages.some((m) => m.draft) ||
      (draftReplies[t.accountId] ?? []).some(
        (d) => (d.threadId && t.messages.some((m) => m.threadId === d.threadId)) || t.messages.some((m) => m.messageId && d.ids.includes(m.messageId)),
      ))

  /** Whether the user has answered, or forwarded, the newest message someone else sent in the conversation, which the list marks with an arrow. */
  const newestFromOthers = (t: Thread) => t.messages.findLast((m) => !m.draft && !isOwn(m.from))
  const hasAnswer = (t: Thread) => Boolean(newestFromOthers(t)?.answered)
  const hasForward = (t: Thread) => Boolean(newestFromOthers(t)?.forwarded)

  const isMuted = (t: Thread) =>
    muted.some(
      (e) =>
        e.accountId === t.accountId &&
        ((e.threadId && e.threadId === t.latest.threadId) || t.messages.some((m) => [m.messageId, ...m.parents].some((id) => id && e.ids.includes(id)))),
    )

  /** ⇧M: mutes conversations, which marks them done and sends what comes in for them later to Done; unmutes muted ones. */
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

  /** The mailing list a conversation came through, from its messages read so far, the newest first. */
  const mailingListOf = (thread: Thread) =>
    [...thread.messages]
      .reverse()
      .map((m) => bodies.ready(m)?.list)
      .find(Boolean)
  const isListMuted = (accountId: string, list: MailingList) => muted.some((e) => e.accountId === accountId && e.list === list.id)

  /**
   * Mutes the mailing list a conversation came through: the conversation and the list's other mail in the inbox are marked
   * done, and what the list sends later goes to Done, read. Unmutes a muted one.
   */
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

  /** A web page in the browser: in the Mac app behind Dispatch, where Settings → Views has feeds' pages open so. */
  function openPage(url: string, behind = settings.feedsBehind === true) {
    if (!canOpen.open) return void window.open(url, '_blank', 'noopener,noreferrer')
    call('POST /api/open', { url, behind }).catch((e) => notify(e.message))
  }

  /** ⇧O: the pages feed items are about, in the browser, behind Dispatch where it says what opened; and for mail, the page
   * on its sender's site that its newest message points to, as Gmail's buttons do, from the list or read so far. */
  function openInBrowser(list: Thread[]) {
    const pages = (thread: Thread) => [...thread.messages].reverse().map((m) => m.action?.url ?? bodies.ready(m)?.action?.url).find(Boolean)
    const actions = list.filter((thread) => !isFeed(thread)).map(pages).filter((url): url is string => Boolean(url))
    // A post about a page elsewhere opens that page, which is what it is about.
    const links = list.map((t) => t.latest.external ?? t.latest.link).filter((link): link is string => Boolean(link))
    if (!links.length && !actions.length) return notify(list.some(isFeed) ? t('This item links to no page.') : t('This message points to no page.'))
    const openAction = async (url: string) => {
      // A summary's action can outlive a feed update. Consult the local list before following it from the list.
      if (settings.linkSafety && (await api<unknown[]>('link-safety/check', { url })).length) {
        notify(t('This link is listed as phishing. Open the message to review its warning.'))
        return
      }
      openPage(url, false)
    }
    actions.forEach((url) => void openAction(url).catch((error) => notify(error.message)))
    links.forEach((url) => openPage(url))
    if (links.length && canOpen.open && settings.feedsBehind) notify(links.length > 1 ? t('Opened {n} pages behind Dispatch', { n: links.length }) : t('Opened {site} behind Dispatch', { site: hostOf(links[0]) }))
  }

  function spam(list: Thread[]) {
    if (feedsCannot(list, t('Feed items can’t be marked spam.'))) return
    if (viewRole === 'spam') move(list, 'inbox', tn(list.length, 'Moved to Inbox', '{n} moved to Inbox'))
    else move(list, 'spam', tn(list.length, 'Marked spam', '{n} marked spam'))
  }

  /** Whether `list` has feed items, which cannot be done what `saying` says; it says so. */
  function feedsCannot(list: Thread[], saying: string) {
    if (!list.some(isFeed)) return false
    notify(saying)
    return true
  }

  /** H: snoozes conversations until a time picked or typed. In Snoozed it changes when they wake. */
  function snooze(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be snoozed.'))) return
    if (isShared(list) && !snoozesHere(list)) return notify(t('Pick mail of one kind to snooze: yours, or what others read too.'))
    const pick = (at: Date) => {
      // Where others read it too, it stays where it is for them, and leaves only this Mac's list until then.
      const done = snoozesHere(list)
        ? tn(list.length, 'Snoozed for you until {time}', '{n} snoozed for you until {time}', { time: timeOf(at) })
        : tn(list.length, 'Snoozed until {time}', '{n} snoozed until {time}', { time: timeOf(at) })
      if (viewRole !== 'snoozed') return move(list, { until: at }, done)
      if (asksFirst(list, ...moveQuestion(list, { until: at }), () => pick(at))) return
      setChecked(new Set())
      api('snooze', { threads: list.map(conversationOf), at: at.toISOString() })
        .then(() => notify(done))
        .catch((e) => notify(e.message))
    }
    setOverlay({ name: 'when', title: t('Snooze until'), choices: snoozeChoices(), onPick: pick })
  }

  /** When a conversation in Snoozed comes back. */
  function wakeOf(t: Thread) {
    const same = (m: { uid?: number; messageId: string | null }) => t.messages.some((s) => s.uid === m.uid || (m.messageId && s.messageId === m.messageId))
    const job = scheduled.snoozed.find((j) => j.accountId === t.accountId && j.folder === t.folder && j.messages.some(same))
    return job && describe(new Date(job.at))
  }

  /** ⌘U: unsubscribes from the lists the conversations came through, the best way each sender offers, and marks them done. */
  async function unsubscribe(list: Thread[]) {
    if (!list.length) return
    // A feed's items unsubscribe from the feed, which asks first itself.
    if (list.some(isFeed)) return unfollow([...new Set(list.filter(isFeed).map((t) => t.latest.feed).filter((id): id is string => Boolean(id)))])
    if (asksFirst(list, tn(list.length, 'Unsubscribe from {n} conversation?', 'Unsubscribe from {n} conversations?', { n: many(list) }), t('Unsubscribe'), () => unsubscribe(list))) return
    notify(t('Unsubscribing…'), false, 15_000)
    const results = await Promise.all(
      list.map(async (thread): Promise<Unsubscribed> => {
        // The newest that offers a way out, among those read so far: a person's answer in a list's conversation has none.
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
    // A sender that only offers a page gets it opened in the browser.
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
    if (one.how === 'failed') return notify(t('Could not unsubscribe: {error}', { error: one.error ?? '' }), false, 6000)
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

  // ——— Conversations dragged from the list onto a folder in the sidebar, as V moves them. ———
  const draggedThreads = useRef<Thread[] | null>(null)

  /**
   * A row dragged: those picked, if it is one of them, else it alone; feeds have no folders to go to. Dropped on a folder
   * in the Finder, or the desktop, they are saved there: a conversation of one message as an .eml file, else as mbox.
   */
  function dragRows(i: number, e: DragEvent<HTMLElement>) {
    const row = threads[i]
    const list = checked.has(row.id) ? threads.filter((t) => checked.has(t.id)) : [row]
    if (list.some(isFeed)) return e.preventDefault()
    draggedThreads.current = list
    e.dataTransfer.setData('text/plain', list.map((t) => t.subject).join('\n'))
    if (canOpen.filesKey) e.dataTransfer.setData('DownloadURL', downloadOf(list, canOpen.filesKey))
    e.dataTransfer.effectAllowed = 'copyMove'
    if (list.length < 2) return
    // More than one shows as how many, rather than as the row the pointer took.
    const badge = Object.assign(document.createElement('div'), { className: 'drag-count', textContent: tn(list.length, '{n} conversation', '{n} conversations') })
    document.body.append(badge)
    e.dataTransfer.setDragImage(badge, 12, 12)
    setTimeout(() => badge.remove())
  }

  /** What the Finder saves of conversations dropped there, as the browser takes it: "type:name:address". */
  function downloadOf(list: Thread[], key: string) {
    const messages = list.flatMap((t) => t.messages)
    if (messages.length === 1) return `message/rfc822:${fileName(messages[0].subject, 'eml')}:${emlUrl(messages[0], key)}`
    const name = list.length === 1 ? list[0].subject || t('(no subject)') : t('{n} conversations', { n: list.length })
    // Handed to the server as the drag starts, long before the Finder asks for them on the drop.
    const { url, ready } = mboxOf(messages, name, key)
    ready.catch(() => {})
    return `application/mbox:${fileName(name, 'mbox')}:${url}`
  }

  const folderAt = (to: View) => (folders[to.account ?? ''] ?? []).find((f) => (to.folder ? f.path === to.folder : f.role === 'inbox'))
  /** Whether the conversations dragged go into this folder: one of their account's, where they aren't, and not Drafts, Starred or Snoozed. */
  function takesThreads(to: View) {
    const list = draggedThreads.current
    const folder = folderAt(to)
    if (!list || !folder || folder.role === 'drafts' || folder.role === 'starred' || folder.role === 'snoozed' || !mayIn(folder, 'insert')) return false
    return mayMove(list) && list.every((t) => t.accountId === to.account && t.folder !== folder.path)
  }

  function dropThreads(to: View) {
    const list = draggedThreads.current
    const folder = folderAt(to)
    draggedThreads.current = null
    if (list && folder) move(list, { path: folder.path }, tn(list.length, 'Moved to {folder}', '{n} moved to {folder}', { folder: folderName(folder) }))
  }

  /** V: the palette, listing the folders of the conversations' account to move them to. */
  function chooseFolder(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be moved to a folder.'))) return
    if (!mayMove(list)) return readOnly(list)
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify(t('Pick conversations from one account to move them to a folder.'))
    const [accountId] = accountIds
    const here = new Set(list.map((t) => t.folder))
    // Snoozed is H's: a conversation put there by hand would have no time to come back at.
    const commands = (folders[accountId] ?? [])
      .filter((f) => !here.has(f.path) && f.role !== 'drafts' && f.role !== 'starred' && f.role !== 'snoozed' && mayIn(f, 'insert'))
      .map((f) => ({ id: f.path, label: folderName(f), group: nameOf(accountId), run: () => move(list, { path: f.path }, tn(list.length, 'Moved to {folder}', '{n} moved to {folder}', { folder: folderName(f) })) }))
    // A name no folder has yet makes that folder, among the account's own, and moves them there.
    const typed = (name: string) =>
      (folders[accountId] ?? []).some((f) => [f.name, f.path, folderName(f)].some((n) => n.toLowerCase() === name.toLowerCase()))
        ? null
        : {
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
    setOverlay({ name: 'palette', commands, placeholder: t('Move to folder…'), typed })
  }

  const isGmail = (accountId?: string) => accounts?.find((a) => a.id === accountId)?.kind === 'google'
  /** A Gmail account's labels of the user's own: its folders without a role, which on Gmail are labels, but Gmail's own. */
  const labelFolders = (accountId: string, known = folders) => (known[accountId] ?? []).filter((f) => !f.role && !GMAIL_OWN.test(f.path))
  /** Labels as the list and the reader show them: by path, as Gmail names a label in another, in their colors. */
  const shownLabels = (accountId: string, paths: string[]) =>
    paths.map((path) => ({ name: path, color: shownColor(folders[accountId]?.find((f) => f.path === path)?.color) }))

  /**
   * L: the palette, listing the account's labels with a check by those the conversations have; picking one puts it on them,
   * or takes it off if all have it, and the palette stays for the next. A name no label has yet makes that label.
   * `known` is the folders as just listed, before they show.
   */
  function chooseLabels(list: Thread[], known = folders) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be labelled.'))) return
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify(t('Pick conversations from one account to label them.'))
    const [accountId] = accountIds
    if (!isGmail(accountId)) {
      const move = k('move')
      return notify(move ? t('Only Gmail has labels. {key} moves conversations to a folder.', { key: shown(move) }) : t('Only Gmail has labels.'))
    }
    const labelled = (t: Thread) => labelsOn(t === openThread ? (openConversation ?? t.messages) : t.messages)
    const commands = labelFolders(accountId, known).map((f) => {
      const on = list.filter((t) => labelled(t).includes(f.path)).length
      const all = on === list.length
      return {
        id: f.path,
        label: f.path,
        group: nameOf(accountId),
        checked: all ? true : on ? ('some' as const) : false,
        // Taking off the label being looked at takes them out of the list, and the palette with them.
        run: () => relabel(list, all ? { add: [], remove: [f.path] } : { add: [f.path], remove: [] }).then((now) => (all && view.folder === f.path) || chooseLabels(now, known)),
      }
    })
    const typed = (name: string) =>
      labelFolders(accountId, known).some((f) => f.path.toLowerCase() === name.toLowerCase())
        ? null
        : {
            id: 'new-label',
            ...named('New label {name}', { name }),
            group: nameOf(accountId),
            run: async () => {
              try {
                const { path } = await call('POST /api/folders', { accountId, name, parent: null })
                const listed = await refreshFolders()
                chooseLabels(await relabel(list, { add: [path], remove: [] }), listed)
              } catch (e) {
                notify((e as Error).message)
              }
            },
          }
    setOverlay({ name: 'palette', commands, placeholder: t('Label as…'), typed })
  }

  /**
   * Puts Gmail labels on conversations and takes others off, in the list and the reader at once and then on the server, and
   * lets Z put each conversation's labels back as they were. Taking off the label being looked at takes them out of its list.
   * Resolves to the conversations as they are now.
   */
  async function relabel(list: Thread[], change: { add: string[]; remove: string[] }, { undoable = true } = {}): Promise<Thread[]> {
    const labels = (change.add.length ? change.add : change.remove).join(', ')
    const [title, confirm] = change.add.length
      ? [tn(list.length, 'Label {n} conversation {labels}?', 'Label {n} conversations {labels}?', { n: many(list), labels }), t('Label')]
      : [tn(list.length, 'Take {labels} off {n} conversation?', 'Take {labels} off {n} conversations?', { n: many(list), labels }), t('Take off')]
    if (asksFirst(list, title, confirm, () => void relabel(list, change, { undoable }))) return list
    const accountId = list[0].accountId
    const before = new Map(list.map((t) => [t, labelsOn(t === openThread ? (openConversation ?? t.messages) : t.messages)]))
    const threadIds = new Set(list.map((t) => t.latest.threadId).filter(Boolean))
    const ids = new Set(list.flatMap((t) => t.messages.map((m) => m.id)))
    const touched = (m: Summary) => ids.has(m.id) || (m.accountId === accountId && m.threadId != null && threadIds.has(m.threadId))
    const after = (m: Summary): Summary =>
      touched(m) ? { ...m, labels: [...new Set([...(m.labels ?? []), ...change.add])].filter((l) => !change.remove.includes(l)).sort() } : m
    const leaving = view.account === accountId && change.remove.includes(view.folder ?? '')
    const labelledIn = viewKey
    if (leaving) {
      const next = nextAfter(new Set(list))
      setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
      setSelectedId(next?.latest.id ?? null)
      setChecked(new Set())
    } else {
      setMessages((ms) => ms.map(after))
    }
    setConversation((c) => c && { ...c, messages: c.messages.map(after) })
    const send = (threads: Thread[], { add, remove }: typeof change) =>
      call('POST /api/labels', { accountId, conversations: threads.map((t) => ({ threadId: t.latest.threadId, ids: idsOf(t.messages), subject: t.subject })), add, remove })
    const request = send(list, change)
    hold(ids, leaving ? null : after, request)
    const several = list.length > 1
    const vars = { n: list.length, labels: (change.add.length ? change.add : change.remove).join(', ') }
    const done = change.add.length
      ? several
        ? t('Labelled {n} conversations {labels}', vars)
        : t('Labelled {labels}', vars)
      : several
        ? t('Took {labels} off {n} conversations', vars)
        : t('Took {labels} off', vars)
    if (undoable) {
      remember({
        run: async () => {
          await request
          // Each conversation gets back what it had: what was added and not on it before goes, what went and was on it comes back.
          const groups = Map.groupBy(list, (t) => {
            const had = before.get(t)!
            return JSON.stringify({ add: change.remove.filter((l) => had.includes(l)), remove: change.add.filter((l) => !had.includes(l)) })
          })
          for (const [key, threads] of groups) {
            const back = JSON.parse(key) as typeof change
            if (back.add.length || back.remove.length) await relabel(threads, back, { undoable: false })
          }
          if (leaving && latestView.current === labelledIn) latestLoad.current('merge')
          notify(several ? t('{n} conversations labelled as before', vars) : t('Labelled as before'))
        },
      })
      notify(done, true)
    }
    try {
      await request
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    return list.map((t) => ({ ...t, messages: t.messages.map(after) }))
  }

  // ——— A conversation's right-click menu in the list, as Mail has it: what the keys do, for the one under the pointer. ———
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)

  /**
   * Right-clicking a conversation acts on it, or, if it is one of those picked, on all of those; any other is selected in
   * place of the picked ones, as in the Finder.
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
    // In a folder another user shares, only what they let the user do.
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
            { id: 'row-snooze', label: snoozesHere(list) ? t('Snooze for me…') : t('Snooze…'), ...group('file'), keys: k('snooze'), run: () => snooze(list) },
            ...(isShared(list) ? [] : [{ id: 'row-mute', label: list.every(isMuted) ? t('Unmute') : t('Mute'), ...group('file'), keys: k('mute'), run: () => toggleMute(list) }]),
            ...(one && mailingListOf(list[0]) && !isShared(list)
              ? [{ id: 'row-mute-list', ...muteListLabel(list[0]), ...group('file'), run: () => toggleMuteList(list[0]) }]
              : []),
            ...(taskFrom && one ? [{ id: 'row-task', label: t('Task from this conversation'), ...group('file'), keys: k('task'), run: () => taskFrom(list[0]) }] : []),
          ]
        : []),
      ...(pages ? [{ id: 'row-browser', label: t('Open in the browser'), ...group('other'), keys: k('browser'), run: () => openInBrowser(list) }] : []),
      ...(mail && movable ? [{ id: 'row-unsubscribe', label: t('Unsubscribe'), ...group('other'), keys: k('unsubscribe'), run: () => unsubscribe(list) }] : []),
      ...(mail && movable ? [{ id: 'row-spam', label: viewRole === 'spam' ? t('Not spam') : t('Mark as spam'), ...group('bad'), keys: k('spam'), danger: true, run: () => spam(list) }] : []),
      ...(movable ? [{ id: 'row-trash', label: t('Delete'), ...group('bad'), keys: k('delete'), run: () => remove(list, t('Deleted')) }] : []),
    ]
  }

  return {
    /** The next action on `list`, everything ⌘A picked, goes ahead without asking: it was asked about already. */
    confirmed: (list: Thread[]) => void (asked.current = list),
    remove,
    discardDrafts,
    move,
    mayMove,
    mayMark,
    isShared,
    snoozesHere,
    flag,
    star,
    toggleRead,
    markDone,
    isDrafts,
    isDraft,
    isDoneless,
    hasDraft,
    hasAnswer,
    hasForward,
    isMuted,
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
    dragRows,
    dragEnd: () => (draggedThreads.current = null),
    takesThreads,
    dropThreads,
    chooseFolder,
    isGmail,
    shownLabels,
    chooseLabels,
    rowMenu,
    closeRowMenu: () => setRowMenu(null),
    openRowMenu,
    feedsCannot,
  }
}
