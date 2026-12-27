import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { call } from '../api'
import { listKey, searchedView, useView } from './view'
import { hideSplash } from '../splash'
import { number, t } from '../i18n'
import { sameMessage, threadsOf, type Thread } from '../mail/threads'
import { EVERY } from '../../../server/mail/listed.ts'
import { sectionOf, type View } from '../mail/view'
import { useData } from './data'
import { filesIn, mailEntry, mailId, tasksIn, threadsIn, type Entry, type FileEntry } from '../list/entries'
import { useEntries } from '../list/useEntries'
import { ranked } from '../search/ranked'
import { foundEntries, inScope, type SearchFound } from '../search/results'
import { useNow } from '../useNow'
import { useConversationSizes } from './useConversationSizes'
import { useHeldChanges } from './useHeldChanges'
import { useMailPages } from './useMailPages'
import { largeFiles } from '../mail/largeFiles'
import type { Summary } from '../../../server/api/mail.ts'

const AHEAD = 10

export function useMailList(view: View, search: string, shown: boolean) {
  const { accountIds, settings, notify, notifyEach, conversations, isOwn } = useData()
  const { scope } = useView()
  const now = useNow()
  const ofFeeds = sectionOf(view) === 'feeds'
  const ofFiles = view.role === 'attachments' && !search
  const [seen, setSeen] = useState(shown)
  const [found, setFound] = useState<SearchFound | null>(null)
  const [reading, setReading] = useState(false)
  const [startAt, setStartAt] = useState<{ thread: string; message: string }>()
  const [conversation, setConversation] = useState<{ threadId: string; messages: Summary[] } | null>(null)
  const [conversationAsked, setConversationAsked] = useState(0)
  const listBeside = useRef(false)
  const shownAt = useRef(0)
  const pendingOpen = useRef<{ id: string; accountId?: string; messageId?: string | null; where: string } | null>(null)
  const [alone, setAlone] = useState<{ thread: Thread; back: () => void } | null>(null)
  const where = listKey(view, search)
  const keepOpen = useRef<Summary | null>(null)
  const read = useRef<Thread | null>(null)

  function reopenKept(loaded: Summary[], where: string) {
    const kept = keepOpen.current
    keepOpen.current = null
    const again = kept && loaded.find((m) => sameMessage(m, kept))
    if (again) pendingOpen.current = { id: again.id, where }
  }

  const order = ofFeeds ? settings.feedOrder : search ? settings.searchOrder : ofFiles ? 'largest' : settings.listOrder
  const oldestOnTop = order === 'oldest'
  const largestFirst = order === 'largest'
  const held = useHeldChanges()
  const isOpen = (m: Summary) => Boolean(read.current?.messages.some((o) => o.id === m.id))
  const { messages, setMessages, hasMore: moreMessages, unloaded, loading, stale, reload, refresh, latest, loadMore, showLastListed } = useMailPages({ view, search, order, held, isOpen, onLoaded: reopenKept })
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const { files, hasMore } = useMemo(() => (ofFiles ? largeFiles(messages, moreMessages) : { files: [], hasMore: moreMessages }), [ofFiles, messages, moreMessages])
  const threads = useMemo(() => {
    if (ofFiles) return []
    const inOrder = oldestOnTop ? threadsOf(messages).toReversed() : threadsOf(messages)
    return order === 'best' || largestFirst ? threadsIn(ranked(inOrder.map(mailEntry), search, order, new Date(), isOwn)) : inOrder
  }, [ofFiles, messages, oldestOnTop, order, search, isOwn])
  const entries = useMemo(() => {
    if (ofFiles) return ranked(files.filter((f) => !hidden.has(f.id)), search, 'largest', now, isOwn)
    const mail = threads.map(mailEntry)
    return found ? ranked([...mail, ...foundEntries(found)].filter((e) => inScope(scope, e.kind)), search, order ?? 'newest', now, isOwn) : mail
  }, [ofFiles, files, hidden, threads, found, scope, search, order, now, isOwn])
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

  const { sizes, askSizes } = useConversationSizes(threads)
  const index = selectedThread ? threads.indexOf(selectedThread) : -1
  const aloneOpen = reading && aloneId !== undefined && selectedId === aloneId ? alone : null
  const opened = reading && selectedThread ? selectedThread : (aloneOpen?.thread ?? null)
  const openThread = shown ? opened : null
  read.current = opened
  const openConversation = useMemo(() => {
    if (!openThread) return null
    const found = conversation?.threadId === openThread.id ? conversation.messages : conversations.ready(openThread)
    return found ? openThread.listedWith(found) : null
  }, [openThread, conversation])
  const current = openThread ?? selectedThread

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
    showLastListed()
    if (pendingOpen.current && pendingOpen.current.where !== where) pendingOpen.current = null
    reload().then(hideSplash)
  }, [accountIds, view, search, reload, seen])

  const wasHidden = useRef(false)
  useEffect(() => {
    if (!shown) return void (wasHidden.current = true)
    setSeen(true)
    if (wasHidden.current && seen && !search) refresh()
    wasHidden.current = false
  }, [shown])

  useEffect(() => {
    const pending = pendingOpen.current
    if (!pending || pending.where !== where || stale) return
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

  const [everything, setEverything] = useState<Thread[] | null>(null)
  const [gathering, setGathering] = useState(false)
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
    const started = held.tick()
    setGathering(true)
    try {
      const found = await call('GET /api/every', searchedView(view, search))
      if (at !== shownAt.current) return
      covered.current = new Set(listed.current.map((t) => t.id))
      setEverything(threadsOf(held.asLeft(found.messages, started)))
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

  const targetFiles = () => (onOpenOne ? [] : filesIn(selection.actedOn))
  const filesWith = (row: FileEntry) => (checked.has(row.id) ? filesIn(selection.checkedEntries) : [row])
  function hideFiles(gone: FileEntry[]) {
    const ids = new Set(gone.map((f) => f.id))
    const stays = (e: Entry) => !ids.has(e.id)
    const next = entries.slice(selection.index).find(stays) ?? entries.findLast(stays)
    setHidden((before) => new Set([...before, ...ids]))
    if (next) select(next.id)
    setChecked(new Set())
  }
  function showFiles(back: FileEntry[]) {
    const ids = new Set(back.map((f) => f.id))
    setHidden((before) => new Set([...before].filter((id) => !ids.has(id))))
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
    return Boolean(near)
  }

  const pickedWith = (row: Thread) => (isChecked(row) ? threads.filter(isChecked) : [row])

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
    largestFirst,
    threads,
    sizes,
    askSizes,
    index,
    openThread,
    openConversation,
    current,
    selectedLeftAt: selection.selectedLeftAt,
    listBeside,
    hold: held.hold,
    takeOut,
    settled,
    reload,
    refresh,
    latest,
    loadMore,
    targets,
    targetTasks,
    ofFiles,
    targetFiles,
    filesWith,
    hideFiles,
    showFiles,
    step,
    check: selection.check,
    extend: selection.extend,
  }
}
