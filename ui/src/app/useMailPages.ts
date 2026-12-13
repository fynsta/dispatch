import { useCallback, useRef, useState } from 'react'
import { call } from '../api'
import { sameMessage } from '../mail/threads'
import { dateOrder, newestFirst } from '../../../server/mail/listed.ts'
import { useData } from './data'
import { sectionOf } from './sections'
import type { HeldChanges } from './useHeldChanges'
import { listKey, searchedView, type View } from './view'
import type { Cursor, Page, Summary } from '../../../server/api/mail.js'
import type { SearchOrder } from '../../../server/api/settings.js'

type Order = (a: Summary, b: Summary) => number
type Rest = { cursor: Cursor | null; left: number }

const NO_REST: Rest = { cursor: null, left: 0 }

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

type Listed = { view: View; search: string; order: SearchOrder | undefined; held: HeldChanges; isOpen: (m: Summary) => boolean; onLoaded: (messages: Summary[], where: string) => void }

export function useMailPages({ view, search, order, held, isOpen, onLoaded }: Listed) {
  const { settings, notify, notifyEach } = useData()
  const [messages, setMessages] = useState<Summary[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [unloaded, setUnloaded] = useState(0)
  const [loading, setLoading] = useState(false)
  const rest = useRef({ copy: NO_REST, deeper: NO_REST })
  const loadId = useRef(0)
  const replacing = useRef<Promise<void> | null>(null)
  const loadedFor = useRef<string | null>(null)
  const lastShown = useRef(new Map<string, Summary[]>())
  const where = listKey(view, search)
  const oldestOnTop = order === 'oldest'
  const byOrder = dateOrder(oldestOnTop)
  const readStay = sectionOf(view) === 'feeds' && view.folder === 'unread'
  const splitsKey = JSON.stringify((settings.searches ?? []).filter((s) => s.split).map((s) => [s.id, s.query, s.account, s.folder, s.role]))

  const fetchPage = useCallback(
    async (asked: { oldest?: boolean; deep?: boolean; cursor?: Cursor | null }, started: number) => {
      const page = await call('GET /api/messages', {
        ...searchedView(view, search),
        order: (asked.oldest ?? oldestOnTop) ? 'oldest' : order === 'best' ? 'best' : undefined,
        deep: asked.deep ? '1' : undefined,
        cursor: asked.cursor ? JSON.stringify(asked.cursor) : undefined,
      })
      return { ...page, messages: held.asLeft(page.messages, started) }
    },
    [view, search, splitsKey, oldestOnTop, order],
  )

  function take(from: 'copy' | 'deeper', page: Page) {
    rest.current = { ...rest.current, [from]: { cursor: page.cursor, left: page.left ?? 0 } }
    const { copy, deeper } = rest.current
    setHasMore(Boolean(copy.cursor || deeper.cursor))
    setUnloaded((copy.cursor ? copy.left : 0) + (deeper.cursor ? deeper.left : 0))
  }

  const whileLoading = useCallback(
    async (work: (current: () => boolean, started: number) => Promise<void>, failed?: () => void) => {
      const id = ++loadId.current
      const current = () => id === loadId.current
      setLoading(true)
      try {
        await work(current, held.tick())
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
        onLoaded(page.messages, where)
        loadedFor.current = where
        setMessages(page.messages)
        rest.current = { ...rest.current, deeper: NO_REST }
        take('copy', page)
        notifyEach(page.errors)
        if (!page.deeper) return
        const deeper = await fetchPage({ deep: true }, started)
        if (!current()) return
        setMessages((list) => appended(list, deeper.messages, newestFirst))
        take('deeper', deeper)
        notifyEach(deeper.errors)
      },
      () => void (loadedFor.current = where),
    )
  }, [whileLoading, fetchPage, notifyEach, view, search])

  const loadNext = useCallback(() => {
    const { copy, deeper } = rest.current
    const from = !copy.cursor && deeper.cursor ? 'deeper' : 'copy'
    return whileLoading(async (current, started) => {
      const page = await fetchPage(from === 'deeper' ? { deep: true, cursor: deeper.cursor } : { cursor: copy.cursor }, started)
      if (!current()) return
      setMessages((list) => appended(list, page.messages, from === 'deeper' ? newestFirst : byOrder))
      take(from, page)
      notifyEach(page.errors)
    })
  }, [whileLoading, fetchPage, notifyEach, byOrder])

  const refreshPage = useCallback(() => {
    const newestEnd = oldestOnTop && !rest.current.copy.cursor
    const keeps = (m: Summary) => (readStay && m.seen) || isOpen(m)
    return whileLoading(async (current, started) => {
      const page = await fetchPage({ oldest: oldestOnTop && !newestEnd }, started)
      if (!current()) return
      setMessages((list) => refreshed(list, page, { loadedTo: rest.current.copy.cursor, byOrder, below: newestEnd ? newestFirst : byOrder, keeps }))
      notifyEach(page.errors)
    })
  }, [whileLoading, fetchPage, notifyEach, byOrder, oldestOnTop, view])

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

  function showLastListed() {
    const before = loadedFor.current
    setMessages((list) => {
      if (before) lastShown.current.set(before, list)
      return lastShown.current.get(where) ?? []
    })
    setHasMore(false)
    rest.current = { copy: NO_REST, deeper: NO_REST }
  }

  return { messages, setMessages, hasMore, unloaded, loading, stale: loadedFor.current !== where, reload, refresh, latest, loadMore, showLastListed }
}
