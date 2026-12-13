import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { call } from '../api'
import { listKey, useView, type View } from './view'
import { hideSplash } from '../splash'
import { number, t } from '../i18n'
import { idsOf, sameMessage, sizeKey, threadsOf, type Thread } from '../mail/threads'
import { EVERY, newestFirst } from '../../../server/mail/listed.ts'
import { isFeed } from '../mail/threadFacts'
import { sectionOf } from './sections'
import { withListed } from '../mail/conversations'
import { useData } from './data'
import { useAsked } from '../useCalled'
import { mailEntry, mailId, ranked, tasksIn, threadsIn, type Entry } from '../list/entries'
import { useEntries } from '../list/useEntries'
import { foundEntries, inScope, type SearchFound } from '../search/results'
import { useNow } from '../useNow'
import type { Cursor, Page, Summary } from '../../../server/api/mail.js'

type Hold =(ids: Iterable<string>, change: ((m: Summary) => Summary) | null, request: Promise<unknown>) => void

const AHEAD = 10

type Order = (a: Summary, b: Summary) => number

const appended = (list: Summary[], more: Summary[], by: Order) => [...list, ...more.filter((m) => !list.some((l) => sameMessage(l, m)))].sort(by)

function refreshed(list: Summary[], page: Page, { loadedTo, byOrder, below, keeps }: { loadedTo: Cursor | null; byOrder: Order; below: Order; keeps: (m: Summary) => boolean }) {
  const pastLoaded = (m: Summary) => {
    const last = loadedTo?.[m.accountId] && list.findLast((l) => l.accountId === m.accountId)
    return Boolean(last && byOrder(last, m) < 0)
  }
  const fresh = page.messages.filter((m) => !pastLoaded(m))
  const end = fresh.at(-1)
  const unpaged = (m: Summary) => Boolean(end && below(end, m) < 0 && page.cursor?.[m.accountId] != null)
  return [...fresh, ...list.filter((m) => (unpaged(m) || keeps(m)) && !fresh.some((p) => sameMessage(p, m)))].sort(byOrder)
}

export function useMailList(view: View, search: string, shown: boolean) {
  const { accounts, accountIds, settings, notify, notifyEach, conversations, isOwn } = useData()
  const { scope } = useView()
  const now = useNow()
  const ofFeeds = sectionOf(view) === 'feeds'
  const [seen, setSeen] = useState(shown)
  const [messages, setMessages] = useState<Summary[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [unloaded, setUnloaded] = useState(0)
  const [loading, setLoading] = useState(false)
  const [found, setFound] = useState<SearchFound | null>(null)
  const [reading, setReading] = useState(false)
  const [startAt, setStartAt] = useState<{ thread: string; message: string }>()
  const [conversation, setConversation] = useState<{ threadId: string; messages: Summary[] } | null>(null)
  const [conversationAsked, setConversationAsked] = useState(0)
  const [everything, setEverything] = useState<Thread[] | null>(null)
  const [gathering, setGathering] = useState(false)
  const listBeside = useRef(false)
  const shownAt = useRef(0)
  const cursor = useRef<Cursor | null>(null)
  const deeperCursor = useRef<Cursor | null>(null)
  const left = useRef({ copy: 0, deeper: 0 })
  const loadId = useRef(0)
  const replacing = useRef<Promise<void> | null>(null)
  const ticks = useRef(0)
  const held = useRef(new Map<string, { change: ((m: Summary) => Summary) | null; done: number | null }>())
  const hold: Hold = (ids, change, request) => {
    const doing = { change, done: null as number | null }
    for (const id of ids) held.current.set(id, doing)
    const done = () => void (doing.done = ++ticks.current)
    request.then(done, done)
  }
  const asLeft = (page: Summary[], started: number) => {
    for (const [id, h] of held.current) if (h.done !== null && h.done < started) held.current.delete(id)
    if (!held.current.size) return page
    return page.flatMap((m) => {
      const h = held.current.get(m.id)
      return !h ? [m] : h.change ? [h.change(m)] : []
    })
  }
  const pendingOpen = useRef<{ id: string; accountId?: string; messageId?: string | null; where: string } | null>(null)
  const [alone, setAlone] = useState<{ thread: Thread; back: () => void } | null>(null)
  const where = listKey(view, search)
  const loadedFor = useRef<string | null>(null)
  const lastShown = useRef(new Map<string, Summary[]>())
  const keepOpen = useRef<Summary | null>(null)

  const order = search && !ofFeeds ? (settings.searchOrder ?? 'best') : ofFeeds ? settings.feedOrder : settings.listOrder
  const oldestOnTop = order === 'oldest'
  const byOrder = oldestOnTop ? (a: Summary, b: Summary) => newestFirst(b, a) : newestFirst
  const threads = useMemo(() => {
    const inOrder = oldestOnTop ? threadsOf(messages).toReversed() : threadsOf(messages)
    return order === 'best' ? threadsIn(ranked(inOrder.map(mailEntry), search, 'best', new Date(), isOwn)) : inOrder
  }, [messages, oldestOnTop, order, search, isOwn])
  const entries = useMemo(() => {
    const mail = threads.map(mailEntry)
    return found ? ranked([...mail, ...foundEntries(found)].filter((e) => inScope(scope, e.kind)), search, order ?? 'newest', now, isOwn) : mail
  }, [threads, found, scope, search, order, now, isOwn])
  const aloneId = alone ? mailId(alone.thread) : undefined
  const selection = useEntries(entries, { unlisted: aloneId })
  const { selected, selectedId, select, checked, setChecked } = selection
  const selectedThread = selected?.kind === 'mail' ? selected.thread : undefined
  const selectThread = (thread: Thread | null | undefined) => select(thread ? mailId(thread) : null)
  const toSelect = useRef<string | null>(null)
  const holding = (id: string) => threads.find((t) => t.messages.some((m) => m.id === id))
  function selectMessage(id: string) {
    const thread = holding(id)
    toSelect.current = thread ? null : id
    if (thread) selectThread(thread)
  }
  useLayoutEffect(() => {
    const thread = toSelect.current && holding(toSelect.current)
    if (thread) (selectThread(thread), (toSelect.current = null))
  }, [threads])
  const isChecked = (thread: Thread) => checked.has(mailId(thread))

  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [sizesAsked, askSizes] = useState(0)
  const sized = threads.slice(0, 200).filter((t) => !isFeed(t))
  useAsked(
    sized.length ? () => call('POST /api/sizes', { conversations: sized.map((t) => ({ key: sizeKey(t), accountId: t.accountId, folder: t.folder, threadId: t.latest.threadId, ids: idsOf(t.messages) })) }) : null,
    [threads, sizesAsked],
    (r) => setSizes(r.sizes),
    { delay: 200 },
  )
  const index = selectedThread ? threads.indexOf(selectedThread) : -1
  const aloneOpen = reading && aloneId !== undefined && selectedId === aloneId ? alone : null
  const opened = reading && selectedThread ? selectedThread : (aloneOpen?.thread ?? null)
  const openThread = shown ? opened : null
  const read = useRef<Thread | null>(null)
  read.current = opened
  const openConversation = useMemo(() => {
    if (!openThread) return null
    const found = conversation?.threadId === openThread.id ? conversation.messages : conversations.ready(openThread)
    return found ? withListed(openThread, found) : null
  }, [openThread, conversation])
  const current = openThread ?? selectedThread

  const splitsKey = JSON.stringify((settings.searches ?? []).filter((s) => s.split).map((s) => [s.id, s.query, s.account, s.folder, s.role]))

  const fetchPage = useCallback(
    async (asked: { oldest?: boolean; deep?: boolean; cursor?: Cursor | null }, started: number) => {
      const page = await call('GET /api/messages', {
        account: view.account,
        folder: view.folder,
        role: view.role,
        split: view.split,
        label: view.label,
        q: search || undefined,
        order: (asked.oldest ?? oldestOnTop) ? 'oldest' : order === 'best' ? 'best' : undefined,
        deep: asked.deep ? '1' : undefined,
        cursor: asked.cursor ? JSON.stringify(asked.cursor) : undefined,
      })
      return { ...page, messages: asLeft(page.messages, started) }
    },
    [view, search, splitsKey, oldestOnTop, order],
  )

  const counted = () => {
    setHasMore(Boolean(cursor.current || deeperCursor.current))
    setUnloaded((cursor.current ? left.current.copy : 0) + (deeperCursor.current ? left.current.deeper : 0))
  }
  const takeCopy = (page: Page) => ((cursor.current = page.cursor), (left.current.copy = page.left ?? 0), counted())
  const takeDeeper = (page: Page) => ((deeperCursor.current = page.cursor), (left.current.deeper = page.left ?? 0), counted())

  const whileLoading = useCallback(
    async (work: (current: () => boolean, started: number) => Promise<void>, failed?: () => void) => {
      const id = ++loadId.current
      const current = () => id === loadId.current
      setLoading(true)
      try {
        await work(current, ++ticks.current)
      } catch (e) {
        if (!current()) return
        notify((e as Error).message)
        failed?.()
      } finally {
        if (current()) setLoading(false)
      }
    },
    [notify],
  )

  const loadFirst = useCallback(() => {
    const where = listKey(view, search)
    return whileLoading(
      async (current, started) => {
        const page = await fetchPage({}, started)
        if (!current()) return
        const kept = keepOpen.current
        if (kept) {
          keepOpen.current = null
          const again = page.messages.find((m) => sameMessage(m, kept))
          if (again) pendingOpen.current = { id: again.id, where }
        }
        loadedFor.current = where
        setMessages(page.messages)
        deeperCursor.current = null
        takeCopy(page)
        notifyEach(page.errors)
        if (!page.deeper) return
        const deeper = await fetchPage({ deep: true }, started)
        if (!current()) return
        setMessages((list) => appended(list, deeper.messages, newestFirst))
        takeDeeper(deeper)
        notifyEach(deeper.errors)
      },
      () => void (loadedFor.current = where),
    )
  }, [whileLoading, fetchPage, notifyEach, view, search])

  const loadNext = useCallback(() => {
    const deep = !cursor.current && Boolean(deeperCursor.current)
    return whileLoading(async (current, started) => {
      const page = await fetchPage(deep ? { deep, cursor: deeperCursor.current } : { cursor: cursor.current }, started)
      if (!current()) return
      setMessages((list) => appended(list, page.messages, deep ? newestFirst : byOrder))
      ;(deep ? takeDeeper : takeCopy)(page)
      notifyEach(page.errors)
    })
  }, [whileLoading, fetchPage, notifyEach, byOrder])

  const refreshPage = useCallback(() => {
    const newestEnd = oldestOnTop && !cursor.current
    const keeps = (m: Summary) => (ofFeeds && view.folder === 'unread' && m.seen) || Boolean(read.current?.messages.some((o) => o.id === m.id))
    return whileLoading(async (current, started) => {
      const page = await fetchPage({ oldest: oldestOnTop && !newestEnd }, started)
      if (!current()) return
      setMessages((list) => refreshed(list, page, { loadedTo: cursor.current, byOrder, below: newestEnd ? newestFirst : byOrder, keeps }))
      notifyEach(page.errors)
    })
  }, [whileLoading, fetchPage, notifyEach, byOrder, oldestOnTop, ofFeeds, view])

  const reload = useCallback(async () => {
    const loading = loadFirst()
    replacing.current = loading
    await loading
    if (replacing.current === loading) replacing.current = null
  }, [loadFirst])
  const refresh = useCallback(async (): Promise<void> => {
    if (!replacing.current) return refreshPage()
    while (replacing.current) await replacing.current
    return latest.current.refresh()
  }, [refreshPage])
  const latest = useRef({ reload, refresh })
  latest.current = { reload, refresh }

  const loadMore = useCallback(() => {
    if (!loading) loadNext()
  }, [loadNext, loading])

  useEffect(() => {
    if (ofFeeds) call('POST /api/feeds/open', { path: view.folder || 'INBOX' }).catch(() => {})
  }, [view.account, view.folder])

  useEffect(() => {
    if (accountIds === null || !seen) return
    if (!accountIds) {
      hideSplash()
      return
    }
    selection.reset()
    setReading(false)
    shownAt.current++
    const before = loadedFor.current
    setMessages((list) => {
      if (before) lastShown.current.set(before, list)
      return lastShown.current.get(where) ?? []
    })
    setHasMore(false)
    cursor.current = null
    deeperCursor.current = null
    if (pendingOpen.current && pendingOpen.current.where !== where) pendingOpen.current = null
    reload().then(hideSplash)
  }, [accountIds, view, search, reload, seen])

  const hidden = useRef(false)
  useEffect(() => {
    if (!shown) return void (hidden.current = true)
    setSeen(true)
    if (hidden.current && seen && !search) refresh()
    hidden.current = false
  }, [shown])

  useEffect(() => {
    const pending = pendingOpen.current
    if (!pending || pending.where !== where || loadedFor.current !== where) return
    const matches = (m: Summary) => sameMessage(m, pending)
    const thread = threads.find((t) => t.messages.some(matches))
    const message = thread?.messages.find(matches)
    if (!thread || !message) return
    pendingOpen.current = null
    setStartAt({ thread: thread.id, message: message.id })
    selectThread(thread)
    setReading(true)
  }, [threads, loading])

  async function openAlone(message: Summary, reveal: () => void, back: () => void) {
    const found = await conversations.get(threadsOf([message])[0])
    const listed = found.filter((m) => m.accountId === message.accountId && m.folder === message.folder && m.id !== message.id)
    const thread = threadsOf([...listed, message]).find((t) => t.messages.includes(message))!
    const before = { selectedId, reading }
    setAlone({ thread, back: () => (select(before.selectedId), setReading(before.reading), back()) })
    setConversation({ threadId: thread.id, messages: found })
    setStartAt({ thread: thread.id, message: message.id })
    selectThread(thread)
    setReading(true)
    reveal()
  }

  function close() {
    if (aloneOpen) aloneOpen.back()
    else if (!listBeside.current) setReading(false)
  }

  const shownNow = useRef({ threads, index, oldestOnTop })
  shownNow.current = { threads, index, oldestOnTop }
  function newerStaying(leaving: Thread[]) {
    const { threads, index: at, oldestOnTop } = shownNow.current
    const ids = new Set(leaving.map((t) => t.id))
    const stays = (t: Thread) => !ids.has(t.id)
    const here = threads[at]
    if (!here || stays(here)) return here
    const below = threads.slice(at + 1).find(stays)
    const above = threads.slice(0, at).findLast(stays)
    return oldestOnTop ? (below ?? above) : (above ?? below)
  }

  function takeOut(leaving: Thread[], ids: Set<string>) {
    const next = newerStaying(leaving)
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    if (aloneOpen && leaving.some((t) => t.id === openThread?.id)) close()
    else selectThread(next)
    setChecked(new Set())
  }

  async function settled(request: Promise<unknown>) {
    try {
      await request
      return true
    } catch (e) {
      notify((e as Error).message)
      reload()
      return false
    }
  }

  useEffect(() => void setConversation((c) => (c && c.threadId === opened?.id ? c : null)), [opened?.id, conversationAsked])
  useEffect(() => {
    if (!opened) return
    let on = true
    conversations.refresh(opened).then((messages) => on && setConversation({ threadId: opened.id, messages }))
    return () => void (on = false)
  }, [opened?.id, conversationAsked])

  useEffect(() => {
    if (reading && !opened) setReading(false)
  }, [reading, opened])

  const allPicked = threads.length > 0 && threads.every(isChecked)
  const more = (hasMore || Boolean(search)) && threads.length > 0
  const all = allPicked ? everything : null
  const covered = useRef(new Set<string>())
  const listed = useRef(threads)
  listed.current = threads
  useEffect(() => {
    if (!everything) return
    if (!threads.length) return setEverything(null)
    const unpicked = threads.filter((t) => !isChecked(t))
    if (!unpicked.length) covered.current = new Set(threads.map((t) => t.id))
    else if (unpicked.every((t) => !covered.current.has(t.id))) setChecked((c) => new Set([...c, ...threads.map(mailId)]))
    else setEverything(null)
  }, [everything, checked, threads])

  async function pickAll() {
    selection.checkAll()
    if (!more || all || gathering) return
    const at = shownAt.current
    const started = ++ticks.current
    setGathering(true)
    try {
      const found = await call('GET /api/every', { account: view.account, folder: view.folder, role: view.role, split: view.split, label: view.label, q: search || undefined })
      if (at !== shownAt.current) return
      covered.current = new Set(listed.current.map((t) => t.id))
      setEverything(threadsOf(asLeft(found.messages, started)))
      notifyEach(found.errors)
      if (found.more) notify(t('Selected the newest {n} of each account', { n: number(EVERY) }))
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setGathering(false)
    }
  }

  const onOpenOne = Boolean(openThread && !(listBeside.current && (all || checked.size)))

  function targets(): Thread[] {
    if (onOpenOne) return [openThread!]
    return all ?? threadsIn(selection.actedOn)
  }

  const targetTasks = () => (onOpenOne ? [] : tasksIn(selection.actedOn))

  function step(delta: number) {
    if (aloneOpen) return
    const next = selection.step(delta, (e) => e.kind === 'mail' || !openThread || listBeside.current)
    if (delta > 0 && hasMore && selection.index + delta >= entries.length - AHEAD) {
      if (!next) stepWhenLoaded.current = true
      loadMore()
    }
  }
  const stepWhenLoaded = useRef(false)
  useEffect(() => {
    if (!stepWhenLoaded.current || loading) return
    stepWhenLoaded.current = false
    selection.step(1)
  }, [entries, loading])

  function selectNearestConversation() {
    const at = selection.index
    const near = entries.slice(at).find((e) => e.kind === 'mail') ?? entries.slice(0, at).findLast((e) => e.kind === 'mail')
    if (near) select(near.id)
  }

  const pickedWith = (row: Thread) => (isChecked(row) ? threads.filter(isChecked) : [row])
  const stale = loadedFor.current !== where

  return {
    messages,
    setMessages,
    hasMore,
    unloaded,
    loading: loading || stale,
    stale,
    entries,
    setFound,
    selected,
    selectedId,
    select,
    selectThread,
    selectNearestConversation,
    selectMessage,
    isChecked,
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
    pickedWith,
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
    selectedLeftAt: selection.selectedLeftAt,
    listBeside,
    hold,
    takeOut,
    settled,
    reload,
    refresh,
    latest,
    loadMore,
    targets,
    targetTasks,
    step,
    check: selection.check,
    extend: selection.extend,
  }
}
