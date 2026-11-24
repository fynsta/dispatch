import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { stepped } from '../listKeys'
import { call } from '../api'
import { FEEDS } from '../../../server/mail/listed.ts'
import { withRecent } from '../mail/searches'
import { roleName, TOGETHER } from '../mail/folders'
import { roleSearch } from '../../../server/mail/foldernames.ts'
import { msOf } from '../../../server/text/dates.ts'
import type { View } from './view'
import { listOf, SECTIONS, type Section } from './sections'
import { useData } from './data'
import { useList, useLists } from './listing'
import { idQuery } from '../../../server/text/addresses.ts'
import { useScreen } from './screen'
import { listKey, useView } from './view'
import { useCalendar } from './useCalendar'
import type { Summary } from '../../../server/api/mail.js'
import type { Found } from '../../../server/api/ai.js'
import type { Occurrence } from '../../../server/api/calendar.js'

const blurSearch = () => (document.activeElement as HTMLElement | null)?.closest('.search-field') && (document.activeElement as HTMLElement).blur()

export function useNavigation({ together, calendar, sections, besideList }: {
  together: boolean
  calendar: Pick<ReturnType<typeof useCalendar>, 'showEvent'>
  sections: Section[]
  besideList: boolean
}) {
  const { settings, saveSettings, notify, accounts, accountOf, folders } = useData()
  const { section, inFeeds, inContacts, view, setView, show, showSection, search, setSearch, setSearchText } = useView()
  const { setOverlay } = useScreen()
  const { setReading, openThread, keepOpen } = useList()
  const lists = useLists()
  const [asking, setAsking] = useState(false)
  const [leavingSearch, setLeavingSearch] = useState(false)
  const searching = Boolean(search) && !leavingSearch

  useEffect(() => {
    if (leavingSearch && !openThread) (setLeavingSearch(false), setSearch(''))
  }, [leavingSearch, openThread])

  function searchFor(text: string) {
    setLeavingSearch(false)
    setSearchText(text)
    setSearch(text)
  }

  function showLabel(accountId: string, path: string) {
    setReading(false)
    show({ account: accountId, folder: path })
  }

  function goTo(role: string) {
    const section = SECTIONS.find((s) => s.shortcut === role)
    if (section) return sections.some((s) => s.id === section.id) && showSection(section.id)
    if (role === 'inbox') return show(view.account && !inContacts && !inFeeds ? { account: view.account } : {})
    const candidates = inFeeds ? [FEEDS] : (accounts ?? []).filter((a) => !view.account || inContacts || a.id === view.account).map((a) => a.id)
    // Gmail's Done is not a folder but all mail outside the inbox.
    const found = candidates.flatMap((id): View[] =>
      roleSearch(accountOf(id), role) ? [{ account: id, role }] : (folders[id] ?? []).filter((f) => f.role === role).map((f) => ({ account: id, folder: f.path })),
    )
    if (role === 'starred' && !inFeeds && candidates.length > 1 && found.length < candidates.length) show({ role })
    else if (found.length === 1) show(found[0])
    else if (found.length > 1 && together && !inFeeds && (!view.account || inContacts) && TOGETHER.includes(role)) show({ role })
    else if (found.length > 1) setOverlay({ name: 'palette', text: roleName(role) })
    else if (!inFeeds && ['starred', 'snoozed'].includes(role)) show(candidates.length === 1 ? { account: candidates[0], role } : { role })
    else notify(t('There is no {folder} folder.', { folder: roleName(role) }))
  }

  function openSearch() {
    setLeavingSearch(false)
    setSearchText(listOf(section) === section ? search : '')
  }

  function openFound(found: Found) {
    setOverlay(null)
    if ('event' in found) return openEvent(found.event)
    openAlone(found.summary)
  }

  const openEvent = (o: Occurrence) => calendar.showEvent(new Date(msOf(o.start)), o.id)

  async function searchAsSaid(text: string) {
    setAsking(true)
    try {
      const { query } = await call('POST /api/ai/query', { text })
      leaveContacts()
      searchFor(query)
      blurSearch()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setAsking(false)
    }
  }

  function closeSearch() {
    setSearchText(null)
    if (openThread && search && !besideList) return setLeavingSearch(true)
    keepOpen.current = openThread && search ? openThread.latest : null
    setLeavingSearch(false)
    setSearch('')
  }

  function leaveContacts() {
    if (inContacts) setView({})
  }

  function searchTyped(query: string) {
    setLeavingSearch(false)
    leaveContacts()
    setSearch(query)
    if (query) saveSettings({ recentSearches: withRecent(settings.recentSearches ?? [], query) })
  }

  function submitSearch(text: string) {
    const question = text.trim().match(/^\?\s*(.+)/)?.[1]
    if (question) return void searchAsSaid(question)
    searchTyped(text.trim())
    blurSearch()
  }

  function searchAll(query: string) {
    setSearchText(query)
    searchTyped(query)
  }

  function cycleInbox(delta: number): boolean {
    if (view.folder || view.role || search || !accounts || accounts.length < 2) return false
    const inboxes: View[] = [...(together ? [{}] : []), ...accounts.map((a) => ({ account: a.id }))]
    const at = inboxes.findIndex((v) => v.account === view.account)
    if (at < 0) return false
    setView(inboxes[stepped(at, delta, inboxes.length, { wrap: true })])
    return true
  }

  const inboxFor = (accountId?: string): View => (accountId && !together ? { account: accountId } : {})

  function openAlone(message: Summary) {
    const from = section
    lists.mail.openAlone(message, () => showSection('mail'), () => showSection(from))
  }

  async function openMail(messageId: string, accountId?: string, split?: string) {
    const message = await call('GET /api/where', { messageId, ...(accountId && { account: accountId }) }).catch(() => null)
    if (message) return openAlone(message)
    const where = { ...inboxFor(accountId), ...(split && { split }) }
    const query = idQuery(messageId)
    lists.mail.pendingOpen.current = { id: '', accountId, messageId, where: listKey(where, query) }
    setView(where)
    searchFor(query)
    setTimeout(blurSearch)
  }

  return {
    asking, searching, searchFor, showLabel, goTo, openSearch, openFound, openEvent, closeSearch, submitSearch,
    searchAll, cycleInbox, inboxFor, openAlone, openMail,
  }
}
