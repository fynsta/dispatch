import { useEffect, useRef } from 'react'
import { call, itemOf } from '../api'
import { t, tn } from '../i18n'
import type { Mark, ThreadFacts } from '../mail/threadFacts'
import { many, type Thread } from '../mail/threads'
import type { Summary } from '../../../server/api/mail.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'
import { useData } from './data'
import { useList } from './listing'
import type { AsksFirst } from './useTriage'
import { useUndoably } from './useUndoably'

export function useMarking({ facts, asksFirst }: { facts: ThreadFacts; asksFirst: AsksFirst }) {
  const sendUndoably = useUndoably()
  const { settings, notify, refreshUnread, countUnread } = useData()
  const { hold, settled, setChecked, setMessages, openThread, close } = useList()
  const { folderOf, folderNameOf, mayMark } = facts

  function sendMark(list: Summary[], name: Mark, to: boolean) {
    const ids = new Set(list.map((m) => m.id))
    if (name === 'seen') for (const m of list) if (m.seen !== to && folderOf(m)?.role === 'inbox') countUnread(m.accountId, to ? -1 : 1)
    const marked = (m: Summary) => ({ ...m, [name]: to })
    setMessages((all) => all.map((m) => (ids.has(m.id) ? marked(m) : m)))
    const request = call('POST /api/flag', { items: list.map(itemOf), flag: name, value: to })
    hold(ids, marked, request)
    if (name === 'seen') request.then(refreshUnread, refreshUnread)
    return request
  }

  function markUndoably(list: Summary[], name: Mark, value: boolean, done: string) {
    const refused = list.find((m) => !mayMark([m], name))
    if (refused) {
      const folder = folderNameOf(refused)
      return notify(name === 'seen' ? t('You may not mark mail read or unread in {folder}.', { folder }) : t('You may not star mail in {folder}.', { folder }))
    }
    if (!list.length) return
    const before = list.filter((m) => m[name] !== value)
    sendUndoably(sendMark(list, name, value), done, () => settled(sendMark(before, name, !value)))
  }

  function markRead(list: Summary[]) {
    const allowed = list.filter((m) => mayMark([m], 'seen'))
    if (allowed.length) void settled(sendMark(allowed, 'seen', true))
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
    const when = settings.markRead
    if (when === 'open') markRead([summary])
    else if (when === 'later') readLater.current.push(setTimeout(() => markRead([summary]), 3 * SECOND_MS))
  }

  function star(list: Thread[]) {
    if (!list.length) return
    const on = list.some((t) => !t.starred)
    const n = many(list)
    if (asksFirst(list, on ? tn(list.length, 'Star {n} conversation?', 'Star {n} conversations?', { n }) : tn(list.length, 'Unstar {n} conversation?', 'Unstar {n} conversations?', { n }), on ? t('Star') : t('Unstar'), () => star(list))) return
    const affected = on ? list.filter((t) => !t.starred).map((t) => t.latest) : list.flatMap((t) => t.messages.filter((m) => m.starred))
    markUndoably(affected, 'starred', on, on ? tn(list.length, 'Starred', '{n} starred') : tn(list.length, 'Unstarred', '{n} unstarred'))
  }

  function readUndoably(list: Thread[]) {
    setChecked(new Set())
    markUndoably(list.flatMap((t) => t.messages.filter((m) => !m.seen)), 'seen', true, tn(list.length, 'Marked read', '{n} marked read'))
  }

  function unreadUndoably(list: Thread[]) {
    if (list.some((t) => t.id === openThread?.id)) close()
    setChecked(new Set())
    markUndoably(list.map((t) => t.latest), 'seen', false, tn(list.length, 'Marked unread', '{n} marked unread'))
  }

  function toggleRead(list: Thread[]) {
    if (!list.length) return
    const on = list.some((t) => !t.seen)
    const n = many(list)
    if (asksFirst(list, on ? tn(list.length, 'Mark {n} conversation read?', 'Mark {n} conversations read?', { n }) : tn(list.length, 'Mark {n} conversation unread?', 'Mark {n} conversations unread?', { n }), on ? t('Mark read') : t('Mark unread'), () => toggleRead(list))) return
    if (on) readUndoably(list)
    else unreadUndoably(list)
  }

  return { markRead, readOnOpen, star, readUndoably, toggleRead }
}
