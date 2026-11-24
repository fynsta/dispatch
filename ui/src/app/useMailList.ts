import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { call } from '../api'
import { listKey, type View } from './view'
import { hideSplash } from '../splash'
import { locale, t } from '../i18n'
import { idsOf, pickedAfter, sameMessage, sizeKey, threadsOf, type Thread } from '../mail/threads'
import { EVERY, newestFirst } from '../../../server/mail/listed.ts'
import { isFeed } from '../mail/threadFacts'
import { sectionOf } from './sections'
import { clamp } from '../../../server/numbers.ts'
import { withOwn } from '../mail/conversations'
import { useData } from './data'
import { useAsked } from '../useCalled'
import { mailEntry, ranked } from '../list/entries'
import type { Cursor, Summary } from '../../../server/api/mail.js'

export type Hold = (ids: Iterable<string>, change: ((m: Summary) => Summary) | null, request: Promise<unknown>) => void

const AHEAD = 10

export function useMailList(view: View, search: string, shown: boolean) {
  const { accountIds, settings, notify, notifyEach, conversations } = useData()
  const ofFeeds = sectionOf(view) === 'feeds'
  const [seen, setSeen] = useState(shown)
  const [messages, setMessages] = useState<Summary[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [unloaded, setUnloaded] = useState(0)
  const [loading, setLoading] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [startAt, setStartAt] = useState<{ thread: string; message: string }>()
  const [conversation, setConversation] = useState<{ threadId: string; messages: Summary[] } | null>(null)
  const [conversationAsked, setConversationAsked] = useState(0)
  const [checked, setChecked] = useState<Set<string>>(new Set())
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
  const anchor = useRef<number | null>(null)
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
    return order === 'best' ? ranked(inOrder.map(mailEntry), search, 'best', new Date()).flatMap((e) => (e.kind === 'mail' ? [e.thread] : [])) : inOrder
  }, [messages, oldestOnTop, order, search])

  const listed = useRef<Thread[]>([])
  useEffect(() => {
    setChecked((c) => pickedAfter(c, listed.current, threads))
    listed.current = threads
  }, [threads])

  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [sizesAsked, askSizes] = useState(0)
  const sized = threads.slice(0, 200).filter((t) => !isFeed(t))
  useAsked(
    sized.length ? () => call('POST /api/sizes', { conversations: sized.map((t) => ({ key: sizeKey(t), accountId: t.accountId, folder: t.folder, threadId: t.latest.threadId, ids: idsOf(t.messages) })) }) : null,
    [threads, sizesAsked],
    (r) => setSizes(r.sizes),
    { delay: 200 },
  )
  const found = threads.findIndex((t) => t.messages.some((m) => m.id === selectedId))
  const lastIndex = useRef(0)
  const index = found >= 0 ? found : clamp(lastIndex.current, 0, Math.max(0, threads.length - 1))
  if (found >= 0) lastIndex.current = found
  const aloneOpen = reading && alone?.thread.messages.some((m) => m.id === selectedId) ? alone : null
  const opened = reading && found >= 0 ? threads[found] : (aloneOpen?.thread ?? null)
  const openThread = shown ? opened : null
  const read = useRef<Thread | null>(null)
  read.current = opened
  const openConversation = useMemo(() => {
    if (!openThread) return null
    const found = conversation?.threadId === openThread.id ? conversation.messages : conversations.ready(openThread)
    return found ? withOwn(openThread, found) : null
  }, [openThread, conversation])
  const current = openThread ?? threads.at(index)
  const movedUnder = useRef(0)
  useLayoutEffect(() => {
    if (found >= 0 || !threads.length || aloneOpen) return
    const gone = selectedId
    const pinned = threads[index].latest.id
    if (gone !== null) movedUnder.current = Date.now()
    setSelectedId(pinned)
  }, [found, threads])

  const splitsKey = JSON.stringify((settings.searches ?? []).filter((s) => s.split).map((s) => [s.id, s.query, s.account, s.folder, s.role]))

  const loadPage = useCallback(
    async (mode: 'replace' | 'more' | 'merge' = 'replace') => {
      const id = ++loadId.current
      const started = ++ticks.current
      setLoading(true)
      const deep = mode === 'more' && !cursor.current && deeperCursor.current
      const newestEnd = mode === 'merge' && oldestOnTop && !cursor.current
      const shown = (list: Summary[], m: Summary) => list.some((l) => sameMessage(l, m))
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
          const again = page.messages.find((m) => sameMessage(m, kept))
          if (again) (setSelectedId(again.id), setReading(true))
        }
        if (mode === 'replace') loadedFor.current = listKey(view, search)
        setMessages((list) => {
          if (mode === 'replace') return page.messages
          if (deep) return [...list, ...page.messages.filter((m) => !shown(list, m))].sort(newestFirst)
          if (mode === 'more') return [...list, ...page.messages.filter((m) => !shown(list, m))].sort(byOrder)
          const readStays = ofFeeds && view.folder === 'unread'
          const pastCursor = (m: Summary) => {
            const loaded = cursor.current?.[m.accountId] && list.findLast((l) => l.accountId === m.accountId)
            return Boolean(loaded && byOrder(loaded, m) < 0)
          }
          const merged = page.messages.filter((m) => !pastCursor(m))
          const last = merged.at(-1)
          const below = newestEnd ? newestFirst : byOrder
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
        notifyEach(page.errors)
        if (page.deeper && mode === 'replace') {
          const deeper = await call('GET /api/messages', { account: view.account, folder: view.folder, role: view.role, q: search, deep: '1' })
          if (id !== loadId.current) return
          deeper.messages = asLeft(deeper.messages, started)
          setMessages((list) => [...list, ...deeper.messages.filter((m) => !shown(list, m))].sort(newestFirst))
          deeperCursor.current = deeper.cursor
          left.current.deeper = deeper.left ?? 0
          counted()
          notifyEach(deeper.errors)
        }
      } catch (e) {
        if (id !== loadId.current) return
        notify((e as Error).message)
        if (mode === 'replace') loadedFor.current = listKey(view, search)
      } finally {
        if (id === loadId.current) setLoading(false)
      }
    },
    [view, search, notify, notifyEach, splitsKey, oldestOnTop],
  )
  const load = useCallback(
    async (mode: 'replace' | 'more' | 'merge' = 'replace'): Promise<void> => {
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

  useEffect(() => {
    if (ofFeeds) call('POST /api/feeds/open', { path: view.folder || 'INBOX' }).catch(() => {})
  }, [view.account, view.folder])

  useEffect(() => {
    if (accountIds === null || !seen) return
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
    if (pendingOpen.current && pendingOpen.current.where !== where) pendingOpen.current = null
    load().then(hideSplash)
  }, [accountIds, view, search, load, seen])

  const hidden = useRef(false)
  useEffect(() => {
    if (!shown) return void (hidden.current = true)
    setSeen(true)
    if (hidden.current && seen && !search) load('merge')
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
    setSelectedId(message.id)
    setReading(true)
  }, [threads, loading])

  async function openAlone(message: Summary, reveal: () => void, back: () => void) {
    const found = await conversations.get(threadsOf([message])[0])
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

  function close() {
    if (aloneOpen) aloneOpen.back()
    else setReading(false)
  }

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

  const allPicked = threads.length > 0 && threads.every((t) => checked.has(t.id))
  const more = (hasMore || Boolean(search)) && threads.length > 0
  const all = allPicked ? everything : null
  const covered = useRef(new Set<string>())
  useEffect(() => {
    if (!everything) return
    if (!threads.length) return setEverything(null)
    const unpicked = threads.filter((t) => !checked.has(t.id))
    if (!unpicked.length) covered.current = new Set(threads.map((t) => t.id))
    else if (unpicked.every((t) => !covered.current.has(t.id))) setChecked(new Set(threads.map((t) => t.id)))
    else setEverything(null)
  }, [everything, checked, threads])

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
      notifyEach(found.errors)
      if (found.more) notify(t('Selected the newest {n} of each account', { n: EVERY.toLocaleString(locale()) }))
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setGathering(false)
    }
  }

  function targets(): Thread[] {
    if (openThread && !(listBeside.current && (all || checked.size))) return [openThread]
    if (all) return all
    const picked = threads.filter((t) => checked.has(t.id))
    return picked.length ? picked : current ? [current] : []
  }

  function step(delta: number) {
    if (aloneOpen) return
    const next = threads[index + delta]
    if (next) setSelectedId(next.latest.id)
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
    // React may run the update after the anchor below has moved to `i`.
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

  const pickedWith = (row: Thread) => (checked.has(row.id) ? threads.filter((t) => checked.has(t.id)) : [row])
  // A list just switched to still shows the one before until its own first page arrives.
  const stale = loadedFor.current !== where

  return {
    messages,
    setMessages,
    hasMore,
    unloaded,
    loading: loading || stale,
    stale,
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
