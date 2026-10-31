import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { call, CONTACTS, FEEDS, type Cursor, type Summary } from '../api'
import type { View } from '../mail/Sidebar'
import { hideSplash } from '../splash'
import { t } from '../i18n'
import { pickedAfter, threadsOf, type Thread } from '../mail/threads'
import { useData } from './data'
import { useView } from './view'
import { idsOf, newestFirst, oldestFirst, sizeKey } from './shared'

/** Which list a view and a search show, as a message waiting to open there names it. */
export const listKey = (view: View, search: string) => JSON.stringify([view.account ?? null, view.folder ?? null, view.role ?? null, view.split ?? null, search])

/**
 * Keeps what the user did to messages shown at once (moved out of the list, marked) as the list loads, until the server has
 * done it: a page asked for before that, and answered from what it had, would put them back as they were. `change` says how
 * a message is marked, or null if it has left; `request` is what asks the server.
 */
export type Hold = (ids: Iterable<string>, change: ((m: Summary) => Summary) | null, request: Promise<unknown>) => void

/** How many conversations from the end of what has loaded stepping down loads the next page. */
const AHEAD = 10

/**
 * The list of mail in the view: its pages, loaded as the view and the search change, newest first or oldest; the
 * conversation selected, those picked with X, and the one read, with the rest of it from other folders.
 */
export function useMailList() {
  const { accounts, settings, notify } = useData()
  const { view, search } = useView()
  const [messages, setMessages] = useState<Summary[]>([])
  const [hasMore, setHasMore] = useState(false)
  // How many of the list's messages are still to load, as far as the server could say: the position counts them in.
  const [unloaded, setUnloaded] = useState(0)
  const [loading, setLoading] = useState(false)
  // The selected conversation is the one holding this message, so it stays selected as the conversation grows.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [conversation, setConversation] = useState<{ threadId: string; messages: Summary[] } | null>(null)
  // Asks for the open conversation again, as when a draft in it was sent.
  const [conversationAsked, setConversationAsked] = useState(0)
  // Conversations picked with X, by thread ID.
  const [checked, setChecked] = useState<Set<string>>(new Set())
  // Every conversation of the view or search, loaded or not, picked with ⌘A: what actions take while all those loaded
  // stay picked. `gathering` while they come, and a new view or search leaves them, also as they come.
  const [everything, setEverything] = useState<Thread[] | null>(null)
  const [gathering, setGathering] = useState(false)
  // Whether the list shows beside the conversation open, which `App` knows once it has measured the window.
  const listBeside = useRef(false)
  const shownAt = useRef(0)
  const cursor = useRef<Cursor | null>(null)
  // A search's pages of what the servers find in older mail, which load once the copy's have, and how many each has left.
  const deeperCursor = useRef<Cursor | null>(null)
  const left = useRef({ copy: 0, deeper: 0 })
  const loadId = useRef(0)
  const replacing = useRef<Promise<void> | null>(null)
  // What was done to messages by ID, and when the server answered (null until it has): see `Hold`. Times are counted
  // off `ticks`, shared with the loads, so that a load and an answer never share one.
  const ticks = useRef(0)
  const held = useRef(new Map<string, { change: ((m: Summary) => Summary) | null; done: number | null }>())
  const hold: Hold = (ids, change, request) => {
    const doing = { change, done: null as number | null }
    for (const id of ids) held.current.set(id, doing)
    const done = () => void (doing.done = ++ticks.current)
    request.then(done, done)
  }
  /** A page as the user has left the messages in it, if it was asked for before the server did what they did (`started`). */
  const asLeft = (page: Summary[], started: number) => {
    for (const [id, h] of held.current) if (h.done !== null && h.done < started) held.current.delete(id)
    if (!held.current.size) return page
    return page.flatMap((m) => {
      const h = held.current.get(m.id)
      return !h ? [m] : h.change ? [h.change(m)] : []
    })
  }
  const anchor = useRef<number | null>(null)
  // A message to open once the list has it: by its ID, or by its Message-ID in an account, as a search may find it in another folder;
  // `where` the view and search it is looked for in (see `listKey`), which forget it when another list shows. With its
  // `date`, older pages load until the list passes it, and `otherwise` runs if it still hasn't come.
  const pendingOpen = useRef<{ id: string; accountId?: string; messageId?: string | null; where: string; date?: string; otherwise?: () => void } | null>(null)
  const where = listKey(view, search)
  // The list whose first page has come, which until then shows the last one's.
  const loadedFor = useRef<string | null>(null)
  // A conversation open as a search closes, open again if the list next loaded has it.
  const keepOpen = useRef<Summary | null>(null)

  // Oldest first, as Settings or ⌘K have it for mail or for feeds, the list starts at the oldest and loads forward in time.
  const oldestOnTop = (view.account === FEEDS ? settings.feedOrder : settings.listOrder) === 'oldest'
  const byOrder = oldestOnTop ? (a: Summary, b: Summary) => newestFirst(b, a) : newestFirst
  const threads = useMemo(() => (oldestOnTop ? threadsOf(messages).toReversed() : threadsOf(messages)), [messages, oldestOnTop])

  // A conversation picked stays so when an older message of it loads and names it otherwise.
  const listed = useRef<Thread[]>([])
  useEffect(() => {
    setChecked((c) => pickedAfter(c, listed.current, threads))
    listed.current = threads
  }, [threads])

  // How many messages each conversation listed has, its answers in Sent and the like too (see /api/sizes), by sizeKey;
  // asked again as the list changes, or once a reply has gone.
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [sizesAsked, askSizes] = useState(0)
  useEffect(() => {
    const wanted = threads.slice(0, 200).filter((t) => t.accountId !== FEEDS)
    if (!wanted.length) return
    let current = true
    const timer = setTimeout(() => {
      const conversations = wanted.map((t) => ({ key: sizeKey(t), accountId: t.accountId, folder: t.folder, threadId: t.latest.threadId, ids: idsOf(t.messages) }))
      call('POST /api/sizes', { conversations })
        .then((r) => current && setSizes(r.sizes))
        .catch(() => {})
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [threads, sizesAsked])
  const found = threads.findIndex((t) => t.messages.some((m) => m.id === selectedId))
  // The selection stays on its conversation as mail comes and goes; one that has left the list leaves it where it was.
  const lastIndex = useRef(0)
  const index = found >= 0 ? found : Math.min(lastIndex.current, Math.max(0, threads.length - 1))
  if (found >= 0) lastIndex.current = found
  const openThread = reading && found >= 0 ? threads[found] : null
  // The conversation read stays listed as the list refreshes, though what was done to it elsewhere would take it out.
  const read = useRef<Thread | null>(null)
  read.current = openThread
  // Only once it has been looked up for the open thread: the one before would show, and load, in its place until then.
  const openConversation = openThread && conversation?.threadId === openThread.id ? conversation.messages : null
  const current = openThread ?? threads[index]
  // Pinned to the conversation it shows, so that mail arriving above it doesn't move it. One that left the list, as
  // another device moved it, hands the selection to the one now in its place, and for a moment keys don't act on that one,
  // which the user may not have seen yet.
  // Before the screen shows it, so that a key pressed as soon as it does already waits.
  const movedUnder = useRef(0)
  useLayoutEffect(() => {
    if (found >= 0 || !threads.length) return
    const gone = selectedId
    const pinned = threads[index].latest.id
    if (gone !== null) movedUnder.current = Date.now()
    setSelectedId(pinned)
  }, [found, threads])

  // The splits of the inboxes, in order, which change what each of their lists has.
  const splitsKey = JSON.stringify((settings.searches ?? []).filter((s) => s.split).map((s) => [s.id, s.query, s.account, s.folder, s.role]))

  const loadPage = useCallback(
    async (mode: 'replace' | 'more' | 'merge' = 'replace') => {
      const id = ++loadId.current
      const started = ++ticks.current
      // Contacts lists people, not mail.
      if (view.account === CONTACTS) return
      setLoading(true)
      // Once the copy's pages of a search have loaded, the next is of what the servers find in older mail.
      const deep = mode === 'more' && !cursor.current && deeperCursor.current
      // Oldest first, once the list has loaded to its end, what is new comes there: the newest page is the one refreshed.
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
          // A message in two folders, as one sent to oneself is, shows once though each folder pages by itself.
          if (mode === 'more') return [...list, ...page.messages.filter((m) => !shown(list, m))].sort(byOrder)
          // In the feeds' Unread, what was read while it shows stays until it is shown again, rather than leaving under the user.
          const readStays = view.account === FEEDS && view.folder === 'unread'
          const last = page.messages.at(-1)
          const below = newestEnd ? newestFirst : byOrder
          const stays = (m: Summary) => (last && below(last, m) < 0) || (readStays && m.seen) || read.current?.messages.some((o) => o.id === m.id)
          return [...page.messages, ...list.filter((m) => stays(m) && !page.messages.some((p) => p.id === m.id))].sort(byOrder)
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
        // The copy on this Mac answered with what it keeps; the servers look for the words in older mail, which joins the list.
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
        if (id === loadId.current) notify((e as Error).message)
      } finally {
        if (id === loadId.current) setLoading(false)
      }
    },
    // The splits change what the server lists for an inbox.
    [view, search, notify, splitsKey, oldestOnTop],
  )
  /** Loads the view's newest page; `more` appends the next older one, `merge` refreshes the top and keeps what is below. */
  const load = useCallback(
    async (mode: 'replace' | 'more' | 'merge' = 'replace'): Promise<void> => {
      // A refresh waits for the view's first page, which it would otherwise cut off before it knows where to page on from.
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

  // Which accounts there are: a label or color changed leaves the list as it is.
  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null
  useEffect(() => {
    if (accountIds === null) return
    // The splash leaves once there is something to show: the welcome without accounts, or the first page of mail.
    if (!accountIds) {
      hideSplash()
      return
    }
    setSelectedId(null)
    lastIndex.current = 0
    setReading(false)
    setChecked(new Set())
    shownAt.current++
    // The last view's mail makes way for the spinner, rather than standing in for this one until it loads.
    setMessages([])
    setHasMore(false)
    cursor.current = null
    deeperCursor.current = null
    // A message waiting to open in another list is not looked for in this one, nor later in the next.
    if (pendingOpen.current && pendingOpen.current.where !== where) pendingOpen.current = null
    load().then(hideSplash)
  }, [accountIds, view, search, load])

  useEffect(() => {
    const pending = pendingOpen.current
    if (!pending || pending.where !== where) return
    // By its Message-ID in any account, where it is not known which: a task's mail, from a list kept on a server.
    const matches = (m: Summary) => m.id === pending.id || Boolean(pending.messageId && (!pending.accountId || m.accountId === pending.accountId) && m.messageId === pending.messageId)
    const message = threads.flatMap((t) => t.messages).find(matches)
    if (!message) {
      const { date, otherwise } = pending
      if (!date || loading || loadedFor.current !== where) return
      if (hasMore && !messages.some((m) => (oldestOnTop ? m.date > date : m.date < date))) return void load('more')
      pendingOpen.current = null
      return otherwise?.()
    }
    pendingOpen.current = null
    setSelectedId(message.id)
    setReading(true)
  }, [threads, loading])

  // The whole conversation, with the replies kept in other folders, for the reader.
  useEffect(() => {
    // Asked for again, it shows as it was until it comes.
    setConversation((c) => (c && c.threadId === openThread?.id ? c : null))
    if (!openThread) return
    const thread = openThread
    let current = true
    call('POST /api/conversation', { accountId: thread.accountId, folder: thread.folder, threadId: thread.latest.threadId, ids: idsOf(thread.messages) })
      .then((list) => {
        if (!current) return
        const missing = thread.messages.filter((m) => !list.some((c) => c.id === m.id || (m.messageId && c.messageId === m.messageId)))
        setConversation({ threadId: thread.id, messages: [...list, ...missing].sort(oldestFirst) })
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [openThread?.id, conversationAsked])

  useEffect(() => {
    if (reading && !openThread) setReading(false)
  }, [reading, openThread])

  // All of the list picked, which may have more than it has loaded: what a search finds beyond the first, or the pages below.
  const allPicked = threads.length > 0 && threads.every((t) => checked.has(t.id))
  const more = (hasMore || Boolean(search)) && threads.length > 0 && view.account !== CONTACTS
  const all = allPicked ? everything : null
  // Everything picked stays picked as further pages load, whose conversations show as picked too; one the user let go of
  // lets go of everything.
  const covered = useRef(new Set<string>())
  useEffect(() => {
    if (!everything) return
    if (!threads.length) return setEverything(null)
    const unpicked = threads.filter((t) => !checked.has(t.id))
    if (!unpicked.length) covered.current = new Set(threads.map((t) => t.id))
    else if (unpicked.every((t) => !covered.current.has(t.id))) setChecked(new Set(threads.map((t) => t.id)))
    else setEverything(null)
  }, [everything, checked, threads])

  /** ⌘A: every conversation the view or search has, loaded or not; those loaded at once, the rest as they come. */
  async function pickAll() {
    setChecked(new Set(threads.map((t) => t.id)))
    if (!more || all || gathering) return
    const at = shownAt.current
    setGathering(true)
    try {
      const found = await call('GET /api/every', { account: view.account, folder: view.folder, role: view.role, split: view.split, q: search || undefined })
      if (at !== shownAt.current) return
      covered.current = new Set(listed.current.map((t) => t.id))
      setEverything(threadsOf(found.messages))
      found.errors.forEach((e) => notify(`${e.email}: ${e.error}`))
      if (found.more) notify(t('Selected the newest {n} of each account', { n: (10000).toLocaleString() }))
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setGathering(false)
    }
  }

  /** What an action applies to: the open conversation, or those picked with X (all of the view's, if picked), or else the selected one. */
  function targets(): Thread[] {
    // With the list beside the open conversation, what is picked in it is what acts, as without one.
    if (openThread && !(listBeside.current && (all || checked.size))) return [openThread]
    if (all) return all
    const picked = threads.filter((t) => checked.has(t.id))
    return picked.length ? picked : current ? [current] : []
  }

  function step(delta: number) {
    const next = threads[index + delta]
    if (next) setSelectedId(next.latest.id)
    // Going down, the next page loads before the end of what has loaded: the list's foot, which loads it as it scrolls
    // into sight, may be out of sight while reading. At the end, the step waits for it.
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
    // React may run the update after the anchor below has moved to `i`, so the range starts from where it is now.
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

  /** ⇧J and ⇧K pick the selected conversation and the next one, growing the selection as they go. */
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
    loading,
    selectedId,
    setSelectedId,
    reading,
    setReading,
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
