import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { call, FEEDS } from '../api'
import type { View } from '../mail/Sidebar'
import { hideSplash } from '../splash'
import { t } from '../i18n'
import { idsOf, newestFirst, pickedAfter, sizeKey, threadsOf, type Thread } from '../mail/threads'
import { withOwn } from '../mail/conversations'
import { useData } from './data'
import { useAsked } from '../useCalled'
import type { Cursor, Summary } from '../../../server/api/mail.js'

/** Identifies the list a view and search show, so a message waiting to open can be tied to it. */
export const listKey = (view: View, search: string) => JSON.stringify([view.account ?? null, view.folder ?? null, view.role ?? null, view.split ?? null, search])

/**
 * Keeps the user's immediate changes to messages (moved out of the list, flagged) applied to pages loaded meanwhile,
 * until the server has carried them out; a page requested before that would otherwise bring the old state back.
 * `change` transforms a message, or is null when it left the list; `request` is the server call.
 */
export type Hold = (ids: Iterable<string>, change: ((m: Summary) => Summary) | null, request: Promise<unknown>) => void

/** Stepping down within this many conversations of the loaded end loads the next page. */
const AHEAD = 10

/**
 * A list of mail, Mail's or Feeds', for `view` and `search`: its pages (reloaded when the view or search changes, newest
 * or oldest first), the selected conversation, those checked with X, and the open conversation with its messages from
 * other folders. It loads once its section is first `shown`, catches up each time it is shown again, and keeps its open
 * conversation while another section shows, though only shows it as `openThread` while its own is.
 */
export function useMailList(view: View, search: string, shown: boolean) {
  const { accounts, settings, notify, conversations } = useData()
  const [seen, setSeen] = useState(shown)
  const [messages, setMessages] = useState<Summary[]>([])
  const [hasMore, setHasMore] = useState(false)
  // How many of the list's messages are still unloaded, as far as the server could tell; the position indicator counts them.
  const [unloaded, setUnloaded] = useState(0)
  const [loading, setLoading] = useState(false)
  // The selected conversation is the one holding this message, so it stays selected as the conversation grows.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  // The message a conversation opens at when one was picked, rather than its first unread or newest.
  const [startAt, setStartAt] = useState<{ thread: string; message: string }>()
  const [conversation, setConversation] = useState<{ threadId: string; messages: Summary[] } | null>(null)
  // Bumped to refetch the open conversation, e.g. after a draft in it was sent.
  const [conversationAsked, setConversationAsked] = useState(0)
  // Conversations checked with X, by thread ID.
  const [checked, setChecked] = useState<Set<string>>(new Set())
  // Every conversation of the view or search, loaded or not, selected with ⌘A; actions apply to all of them while all
  // loaded ones stay checked. `gathering` is true while they are being fetched; a new view or search clears them, even mid-fetch.
  const [everything, setEverything] = useState<Thread[] | null>(null)
  const [gathering, setGathering] = useState(false)
  // Whether the list is shown beside the open conversation; `App` sets it once it has measured the window.
  const listBeside = useRef(false)
  const shownAt = useRef(0)
  const cursor = useRef<Cursor | null>(null)
  // A search's further pages from the servers' older mail, loaded after the local copy's pages, and how many each has left.
  const deeperCursor = useRef<Cursor | null>(null)
  const left = useRef({ copy: 0, deeper: 0 })
  const loadId = useRef(0)
  const replacing = useRef<Promise<void> | null>(null)
  // Held changes by message ID, with the tick at which the server answered (null until then); see `Hold`. Ticks are
  // shared with page loads so a load and an answer never share a value.
  const ticks = useRef(0)
  const held = useRef(new Map<string, { change: ((m: Summary) => Summary) | null; done: number | null }>())
  const hold: Hold = (ids, change, request) => {
    const doing = { change, done: null as number | null }
    for (const id of ids) held.current.set(id, doing)
    const done = () => void (doing.done = ++ticks.current)
    request.then(done, done)
  }
  /** Applies held changes to a page that was requested (`started` tick) before the server finished them. */
  const asLeft = (page: Summary[], started: number) => {
    for (const [id, h] of held.current) if (h.done !== null && h.done < started) held.current.delete(id)
    if (!held.current.size) return page
    return page.flatMap((m) => {
      const h = held.current.get(m.id)
      return !h ? [m] : h.change ? [h.change(m)] : []
    })
  }
  const anchor = useRef<number | null>(null)
  // A message to open once the list has it, found by ID or by Message-ID in an account (a search may find it in another
  // folder). `where` is the list it is looked for in (see `listKey`); it is forgotten when another list shows.
  const pendingOpen = useRef<{ id: string; accountId?: string; messageId?: string | null; where: string } | null>(null)
  // A conversation opened on its own rather than from the list (from the calendar, a link, someone's panel): it needn't
  // be listed, J and K don't move from it, and closing it brings back what showed before.
  const [alone, setAlone] = useState<{ thread: Thread; back: () => void } | null>(null)
  const where = listKey(view, search)
  // The list (`listKey`) whose first page has arrived.
  const loadedFor = useRef<string | null>(null)
  // What each list held when another was shown, by `listKey`, shown again at once while it reloads.
  const lastShown = useRef(new Map<string, Summary[]>())
  // A conversation open when a search closes is reopened if the next loaded list contains it.
  const keepOpen = useRef<Summary | null>(null)

  // With oldest first (Settings or ⌘K, separately for mail and feeds) the list starts at the oldest and loads forward in time.
  const oldestOnTop = (view.account === FEEDS ? settings.feedOrder : settings.listOrder) === 'oldest'
  const byOrder = oldestOnTop ? (a: Summary, b: Summary) => newestFirst(b, a) : newestFirst
  const threads = useMemo(() => (oldestOnTop ? threadsOf(messages).toReversed() : threadsOf(messages)), [messages, oldestOnTop])

  // A checked conversation stays checked when an older message of it loads and gives it a different ID.
  const listed = useRef<Thread[]>([])
  useEffect(() => {
    setChecked((c) => pickedAfter(c, listed.current, threads))
    listed.current = threads
  }, [threads])

  // Message count per listed conversation, including replies in Sent and the like (see /api/sizes), by sizeKey;
  // refetched when the list changes or a reply has been sent.
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [sizesAsked, askSizes] = useState(0)
  const sized = threads.slice(0, 200).filter((t) => t.accountId !== FEEDS)
  useAsked(
    sized.length ? () => call('POST /api/sizes', { conversations: sized.map((t) => ({ key: sizeKey(t), accountId: t.accountId, folder: t.folder, threadId: t.latest.threadId, ids: idsOf(t.messages) })) }) : null,
    [threads, sizesAsked],
    (r) => setSizes(r.sizes),
    { delay: 200 },
  )
  const found = threads.findIndex((t) => t.messages.some((m) => m.id === selectedId))
  // The selection follows its conversation as mail comes and goes; if that conversation left the list, the index stays where it was.
  const lastIndex = useRef(0)
  const index = found >= 0 ? found : Math.min(lastIndex.current, Math.max(0, threads.length - 1))
  if (found >= 0) lastIndex.current = found
  const aloneOpen = reading && alone?.thread.messages.some((m) => m.id === selectedId) ? alone : null
  const opened = reading && found >= 0 ? threads[found] : (aloneOpen?.thread ?? null)
  const openThread = shown ? opened : null
  // Keeps the open conversation listed across refreshes, even if a change made elsewhere would remove it.
  const read = useRef<Thread | null>(null)
  read.current = opened
  // Null until the conversation has been fetched for the open thread, here or ahead; otherwise the previous one would show
  // in its place.
  const openConversation = useMemo(() => {
    if (!openThread) return null
    const found = conversation?.threadId === openThread.id ? conversation.messages : conversations.ready(openThread)
    return found ? withOwn(openThread, found) : null
  }, [openThread, conversation])
  const current = openThread ?? threads[index]
  // The selection is pinned to its conversation, so mail arriving above doesn't move it. If the conversation left the
  // list (e.g. another device moved it), the selection passes to the one now in its place, and keys are ignored for a
  // moment since the user may not have seen that one yet. Layout effect, so a key pressed right then already waits.
  const movedUnder = useRef(0)
  useLayoutEffect(() => {
    if (found >= 0 || !threads.length || aloneOpen) return
    const gone = selectedId
    const pinned = threads[index].latest.id
    if (gone !== null) movedUnder.current = Date.now()
    setSelectedId(pinned)
  }, [found, threads])

  // The inbox splits in order; changing them changes what each inbox list holds.
  const splitsKey = JSON.stringify((settings.searches ?? []).filter((s) => s.split).map((s) => [s.id, s.query, s.account, s.folder, s.role]))

  const loadPage = useCallback(
    async (mode: 'replace' | 'more' | 'merge' = 'replace') => {
      const id = ++loadId.current
      const started = ++ticks.current
      setLoading(true)
      // Once the local copy's pages of a search are exhausted, the next page comes from the servers' older mail.
      const deep = mode === 'more' && !cursor.current && deeperCursor.current
      // Oldest first, with the list loaded to its end: new mail arrives at the end, so the newest page is the one to refresh.
      const newestEnd = mode === 'merge' && oldestOnTop && !cursor.current
      const shown = (list: Summary[], m: Summary) => list.some((l) => l.id === m.id || (m.messageId && l.messageId === m.messageId))
      const counted = () => {
        setHasMore(Boolean(cursor.current || deeperCursor.current))
        setUnloaded((cursor.current ? left.current.copy : 0) + (deeperCursor.current ? left.current.deeper : 0))
      }
      try {
        const page = await call('GET /api/messages', {
          account: view.account,
          folder: view.folder,
          role: view.role,
          split: view.split,
          q: search || undefined,
          order: oldestOnTop && !newestEnd ? 'oldest' : undefined,
          deep: deep ? '1' : undefined,
          cursor: deep ? JSON.stringify(deeperCursor.current) : mode === 'more' && cursor.current ? JSON.stringify(cursor.current) : undefined,
        })
        if (id !== loadId.current) return
        page.messages = asLeft(page.messages, started)
        const kept = mode === 'replace' && keepOpen.current
        if (kept) {
          keepOpen.current = null
          const again = page.messages.find((m) => m.id === kept.id || (m.accountId === kept.accountId && kept.messageId && m.messageId === kept.messageId))
          if (again) (setSelectedId(again.id), setReading(true))
        }
        if (mode === 'replace') loadedFor.current = listKey(view, search)
        setMessages((list) => {
          if (mode === 'replace') return page.messages
          if (deep) return [...list, ...page.messages.filter((m) => !shown(list, m))].sort(newestFirst)
          // A message in two folders (e.g. one sent to oneself) is listed once although each folder pages separately.
          if (mode === 'more') return [...list, ...page.messages.filter((m) => !shown(list, m))].sort(byOrder)
          // In the feeds' Unread view, items read while it is shown stay until the view is shown again, so they don't vanish under the user.
          const readStays = view.account === FEEDS && view.folder === 'unread'
          // Once mail has left the list, its first page can reach past the cursor; that mail comes with the next page.
          const pastCursor = (m: Summary) => {
            const loaded = cursor.current?.[m.accountId] && list.findLast((l) => l.accountId === m.accountId)
            return Boolean(loaded && byOrder(loaded, m) < 0)
          }
          const merged = page.messages.filter((m) => !pastCursor(m))
          const last = merged.at(-1)
          const below = newestEnd ? newestFirst : byOrder
          // What is below the refreshed page stays only where that account has more pages; with none, the page is all there is.
          const unpaged = (m: Summary) => Boolean(last && below(last, m) < 0 && page.cursor?.[m.accountId] != null)
          const stays = (m: Summary) => unpaged(m) || (readStays && m.seen) || read.current?.messages.some((o) => o.id === m.id)
          return [...merged, ...list.filter((m) => stays(m) && !merged.some((p) => p.id === m.id))].sort(byOrder)
        })
        if (deep) {
          deeperCursor.current = page.cursor
          left.current.deeper = page.left ?? 0
          counted()
        } else if (mode !== 'merge') {
          cursor.current = page.cursor
          left.current.copy = page.left ?? 0
          if (mode === 'replace') deeperCursor.current = null
          counted()
        }
        page.errors.forEach((e) => notify(`${e.email}: ${e.error}`))
        // The local copy answered with what it has; now the servers search older mail for the words and the results join the list.
        if (page.deeper && mode === 'replace') {
          const deeper = await call('GET /api/messages', { account: view.account, folder: view.folder, role: view.role, q: search, deep: '1' })
          if (id !== loadId.current) return
          deeper.messages = asLeft(deeper.messages, started)
          setMessages((list) => [...list, ...deeper.messages.filter((m) => !shown(list, m))].sort(newestFirst))
          deeperCursor.current = deeper.cursor
          left.current.deeper = deeper.left ?? 0
          counted()
          deeper.errors.forEach((e) => notify(`${e.email}: ${e.error}`))
        }
      } catch (e) {
        if (id !== loadId.current) return
        notify((e as Error).message)
        if (mode === 'replace') loadedFor.current = listKey(view, search)
      } finally {
        if (id === loadId.current) setLoading(false)
      }
    },
    // Splits change what the server lists for an inbox.
    [view, search, notify, splitsKey, oldestOnTop],
  )
  /** Loads the view's newest page; `more` appends the next older one, `merge` refreshes the top and keeps what is below. */
  const load = useCallback(
    async (mode: 'replace' | 'more' | 'merge' = 'replace'): Promise<void> => {
      // A refresh waits for the first page of the view; otherwise it would cut that page off before the cursor to page on is known.
      if (mode === 'merge' && replacing.current) {
        while (replacing.current) await replacing.current
        return latestLoad.current('merge')
      }
      if (mode !== 'replace') return loadPage(mode)
      const loading = loadPage(mode)
      replacing.current = loading
      await loading
      if (replacing.current === loading) replacing.current = null
    },
    [loadPage],
  )
  const latestLoad = useRef(load)
  latestLoad.current = load

  const loadMore = useCallback(() => {
    if (!loading) load('more')
  }, [load, loading])

  // Only opening a feeds folder fetches its feeds, not each reload of its list.
  useEffect(() => {
    if (view.account === FEEDS) call('POST /api/feeds/open', { path: view.folder || 'INBOX' }).catch(() => {})
  }, [view.account, view.folder])

  // Which accounts exist; a changed label or color leaves this string, and the list, unchanged.
  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null
  useEffect(() => {
    if (accountIds === null || !seen) return
    // Hide the splash once there is something to show: the welcome screen without accounts, or the first page of mail.
    if (!accountIds) {
      hideSplash()
      return
    }
    setSelectedId(null)
    lastIndex.current = 0
    setReading(false)
    setChecked(new Set())
    shownAt.current++
    const before = loadedFor.current
    setMessages((list) => {
      if (before) lastShown.current.set(before, list)
      return lastShown.current.get(where) ?? []
    })
    setHasMore(false)
    cursor.current = null
    deeperCursor.current = null
    // Drop a pending open that belongs to another list.
    if (pendingOpen.current && pendingOpen.current.where !== where) pendingOpen.current = null
    load().then(hideSplash)
  }, [accountIds, view, search, load, seen])

  // Shown again after another section, the list catches up with what changed meanwhile.
  const hidden = useRef(false)
  useEffect(() => {
    if (!shown) return void (hidden.current = true)
    setSeen(true)
    if (hidden.current && seen && !search) load('merge')
    hidden.current = false
  }, [shown])

  useEffect(() => {
    const pending = pendingOpen.current
    if (!pending || pending.where !== where) return
    // Match by Message-ID in any account when the account is unknown (e.g. a task's mail from a server-side list).
    const matches = (m: Summary) => m.id === pending.id || Boolean(pending.messageId && (!pending.accountId || m.accountId === pending.accountId) && m.messageId === pending.messageId)
    const thread = threads.find((t) => t.messages.some(matches))
    const message = thread?.messages.find(matches)
    if (!thread || !message) return
    pendingOpen.current = null
    setStartAt({ thread: thread.id, message: message.id })
    setSelectedId(message.id)
    setReading(true)
  }, [threads, loading])

  /**
   * Opens `message`'s conversation on its own, without the list, once it is fetched: `reveal` then shows Mail, and
   * closing it brings back the list's selection as it was and runs `back`.
   */
  async function openAlone(message: Summary, reveal: () => void, back: () => void) {
    const found = await conversations.get(threadsOf([message])[0])
    // Of the conversation, what its folder holds, as the list would show it.
    const listed = found.filter((m) => m.accountId === message.accountId && m.folder === message.folder && m.id !== message.id)
    const thread = threadsOf([...listed, message]).find((t) => t.messages.includes(message))!
    const before = { selectedId, reading }
    setAlone({ thread, back: () => (setSelectedId(before.selectedId), setReading(before.reading), back()) })
    setConversation({ threadId: thread.id, messages: found })
    setStartAt({ thread: thread.id, message: message.id })
    setSelectedId(message.id)
    setReading(true)
    reveal()
  }

  /** Closes the open conversation: back to the list, or to what showed before one opened on its own. */
  function close() {
    if (aloneOpen) aloneOpen.back()
    else setReading(false)
  }

  // Fetches the whole conversation again, including replies kept in other folders, for the reader, which shows what was
  // fetched ahead meanwhile, else waits. When refetching the same thread, keep showing the current copy until the new one arrives.
  useEffect(() => setConversation((c) => (c && c.threadId === opened?.id ? c : null)), [opened?.id, conversationAsked])
  useEffect(() => {
    if (!opened) return
    let on = true
    conversations.refresh(opened).then((messages) => on && setConversation({ threadId: opened.id, messages }))
    return () => void (on = false)
  }, [opened?.id, conversationAsked])

  useEffect(() => {
    if (reading && !opened) setReading(false)
  }, [reading, opened])

  // The whole loaded list is checked; the list may hold more than is loaded (search results beyond the first page, or pages below).
  const allPicked = threads.length > 0 && threads.every((t) => checked.has(t.id))
  const more = (hasMore || Boolean(search)) && threads.length > 0
  const all = allPicked ? everything : null
  // The ⌘A selection extends to conversations from pages loaded later; unchecking any one drops the whole selection.
  const covered = useRef(new Set<string>())
  useEffect(() => {
    if (!everything) return
    if (!threads.length) return setEverything(null)
    const unpicked = threads.filter((t) => !checked.has(t.id))
    if (!unpicked.length) covered.current = new Set(threads.map((t) => t.id))
    else if (unpicked.every((t) => !covered.current.has(t.id))) setChecked(new Set(threads.map((t) => t.id)))
    else setEverything(null)
  }, [everything, checked, threads])

  /** ⌘A: selects every conversation of the view or search, loaded or not: the loaded ones at once, the rest once fetched. */
  async function pickAll() {
    setChecked(new Set(threads.map((t) => t.id)))
    if (!more || all || gathering) return
    const at = shownAt.current
    const started = ++ticks.current
    setGathering(true)
    try {
      const found = await call('GET /api/every', { account: view.account, folder: view.folder, role: view.role, split: view.split, q: search || undefined })
      if (at !== shownAt.current) return
      covered.current = new Set(listed.current.map((t) => t.id))
      setEverything(threadsOf(asLeft(found.messages, started)))
      found.errors.forEach((e) => notify(`${e.email}: ${e.error}`))
      if (found.more) notify(t('Selected the newest {n} of each account', { n: (10000).toLocaleString() }))
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setGathering(false)
    }
  }

  /** What an action applies to: the open conversation, else the checked ones (everything, after ⌘A), else the selected one. */
  function targets(): Thread[] {
    // With the list beside the open conversation, what is checked in the list takes precedence over the open one.
    if (openThread && !(listBeside.current && (all || checked.size))) return [openThread]
    if (all) return all
    const picked = threads.filter((t) => checked.has(t.id))
    return picked.length ? picked : current ? [current] : []
  }

  function step(delta: number) {
    if (aloneOpen) return
    const next = threads[index + delta]
    if (next) setSelectedId(next.latest.id)
    // Going down loads the next page ahead of the end: the list's foot, which normally loads it on scrolling into
    // view, may be offscreen while reading. At the very end, the step waits for the page.
    if (delta > 0 && hasMore && index + delta >= threads.length - AHEAD) {
      if (!next) stepWhenLoaded.current = true
      loadMore()
    }
  }
  const stepWhenLoaded = useRef(false)
  useEffect(() => {
    if (!stepWhenLoaded.current || loading) return
    stepWhenLoaded.current = false
    const next = threads[index + 1]
    if (next) setSelectedId(next.latest.id)
  }, [threads, loading])

  function check(i: number, range = false) {
    const thread = threads[i]
    if (!thread) return
    // Capture the anchor now: React may run the update after the anchor below has moved to `i`.
    const from = range ? anchor.current : null
    setChecked((picked) => {
      const next = new Set(picked)
      if (from !== null) {
        threads.slice(Math.min(from, i), Math.max(from, i) + 1).forEach((t) => next.add(t.id))
      } else if (next.has(thread.id)) next.delete(thread.id)
      else next.add(thread.id)
      return next
    })
    anchor.current = i
  }

  /** ⇧J and ⇧K check the selected conversation and the next one, growing the selection as they go. */
  function extend(delta: number) {
    const here = threads[index]
    const next = threads[index + delta]
    if (!here) return
    setChecked((picked) => new Set(picked).add(here.id).add((next ?? here).id))
    if (next) setSelectedId(next.latest.id)
    anchor.current = index + (next ? delta : 0)
  }

  function onCheck(i: number, e: MouseEvent) {
    check(i, e.shiftKey)
  }

  return {
    messages,
    setMessages,
    hasMore,
    unloaded,
    // A list just switched to still shows the one before until its own first page arrives.
    loading: loading || loadedFor.current !== where,
    selectedId,
    setSelectedId,
    reading: shown && reading,
    setReading,
    alone: Boolean(aloneOpen),
    openAlone,
    close,
    startAt,
    setStartAt,
    setConversation,
    setConversationAsked,
    checked,
    setChecked,
    all,
    gathering,
    pickAll,
    pendingOpen,
    keepOpen,
    oldestOnTop,
    threads,
    sizes,
    askSizes,
    index,
    openThread,
    openConversation,
    current,
    movedUnder,
    listBeside,
    hold,
    load,
    latestLoad,
    loadMore,
    targets,
    step,
    check,
    extend,
    onCheck,
  }
}
