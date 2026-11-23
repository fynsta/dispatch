import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { call, CONTACTS } from '../api'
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

/** Blurs the search field, as ↵ does on a typed search, so keys act on the results and / edits the search. */
const blurSearch = () => (document.activeElement as HTMLElement | null)?.closest('.search-field') && (document.activeElement as HTMLElement).blur()

/**
 * Navigation: Go to, cycling inboxes, labels, search (typed, asked in words, or found by Ask) and leaving it, and opening
 * a message's conversation on its own.
 */
export function useNavigation({ together, calendar, sections, besideList }: {
  together: boolean
  calendar: Pick<ReturnType<typeof useCalendar>, 'showEvent'>
  sections: Section[]
  besideList: boolean
}) {
  const { settings, saveSettings, notify, accounts, accountOf, folders } = useData()
  const { section, view, setView, show, showSection, search, setSearch, setSearchText } = useView()
  const { setOverlay } = useScreen()
  const { setReading, openThread, keepOpen } = useList()
  const lists = useLists()
  const inFeeds = view.account === FEEDS
  const inContacts = view.account === CONTACTS
  // Whether AI is turning words typed after ? into a search.
  const [asking, setAsking] = useState(false)
  // The search was closed while reading one of its results; it ends once that conversation is left, and stays open until then.
  const [leavingSearch, setLeavingSearch] = useState(false)
  const searching = Boolean(search) && !leavingSearch

  useEffect(() => {
    if (leavingSearch && !openThread) (setLeavingSearch(false), setSearch(''))
  }, [leavingSearch, openThread])

  /** Searches the shown list for `text`, shown in the search field. */
  function searchFor(text: string) {
    setLeavingSearch(false)
    setSearchText(text)
    setSearch(text)
  }

  /** Shows a label's list, as when it is picked in the sidebar. */
  function showLabel(accountId: string, path: string) {
    setReading(false)
    show({ account: accountId, folder: path })
  }

  /** G plus a key: goes to the section or folder role. When several accounts have one, the palette opens filtered to it. */
  function goTo(role: string) {
    const section = SECTIONS.find((s) => s.shortcut === role)
    if (section) return sections.some((s) => s.id === section.id) && showSection(section.id)
    if (role === 'inbox') return show(view.account && !inContacts && !inFeeds ? { account: view.account } : {})
    const candidates = inFeeds ? [FEEDS] : (accounts ?? []).filter((a) => !view.account || inContacts || a.id === view.account).map((a) => a.id)
    // Gmail's Done is not a folder but all mail outside the inbox, listed by role.
    const found = candidates.flatMap((id): View[] =>
      roleSearch(accountOf(id), role) ? [{ account: id, role }] : (folders[id] ?? []).filter((f) => f.role === role).map((f) => ({ account: id, folder: f.path })),
    )
    // Starred across several accounts, some without a starred folder: show all starred mail together (Gmail's folder
    // plus the others' starred mail wherever it is).
    if (role === 'starred' && !inFeeds && candidates.length > 1 && found.length < candidates.length) show({ role })
    else if (found.length === 1) show(found[0])
    // From All accounts, show the role's folders of every account together, where supported.
    else if (found.length > 1 && together && !inFeeds && (!view.account || inContacts) && TOGETHER.includes(role)) show({ role })
    // The palette matches folders by the names it displays.
    else if (found.length > 1) setOverlay({ name: 'palette', text: roleName(role) })
    // Starred without a host folder is the account's starred mail wherever it is; Snoozed is empty until the first
    // snooze creates it.
    else if (!inFeeds && ['starred', 'snoozed'].includes(role)) show(candidates.length === 1 ? { account: candidates[0], role } : { role })
    else notify(t('There is no {folder} folder.', { folder: roleName(role) }))
  }

  /** Opens the head's search field with the search the section shows: its own list's, where it has a list. */
  function openSearch() {
    setLeavingSearch(false)
    setSearchText(listOf(section) === section ? search : '')
  }

  /** Opens a result of Ask your mail: a message's conversation on its own, or an event in the calendar. */
  function openFound(found: Found) {
    setOverlay(null)
    if ('event' in found) return openEvent(found.event)
    openAlone(found.summary)
  }

  /** Shows a found event in the calendar on its day. */
  const openEvent = (o: Occurrence) => calendar.showEvent(new Date(msOf(o.start)), o.id)

  /** Turns a question in plain words (typed after `?`) into a Dispatch search query, which the field then shows. */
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

  /**
   * Ends the search and returns to the list it searched. An open conversation stays open when the list beside it also
   * holds it; otherwise the search ends once the conversation is closed.
   */
  function closeSearch() {
    setSearchText(null)
    if (openThread && search && !besideList) return setLeavingSearch(true)
    keepOpen.current = openThread && search ? openThread.latest : null
    setLeavingSearch(false)
    setSearch('')
  }

  /** People lists people, not mail, so a search from there leaves it and searches all mail. */
  function leaveContacts() {
    if (inContacts) setView({})
  }

  /** Runs a typed or recent search and records it as the newest recent search. */
  function searchTyped(query: string) {
    setLeavingSearch(false)
    leaveContacts()
    setSearch(query)
    if (query) saveSettings({ recentSearches: withRecent(settings.recentSearches ?? [], query) })
  }

  /** ⌘↵ in a section's own search: searches all mail and events for the words, shown in the field. */
  function searchAll(query: string) {
    setSearchText(query)
    searchTyped(query)
  }

  /** Tab and ⇧Tab: cycles through the all-accounts inbox and each account's inbox. Returns false when there is nothing to cycle to. */
  function cycleInbox(delta: number): boolean {
    if (view.folder || view.role || search || !accounts || accounts.length < 2) return false
    const inboxes: View[] = [...(together ? [{}] : []), ...accounts.map((a) => ({ account: a.id }))]
    const at = inboxes.findIndex((v) => v.account === view.account)
    if (at < 0) return false
    setView(inboxes[(at + delta + inboxes.length) % inboxes.length])
    return true
  }

  /** The inbox a message of `accountId` is listed in: All accounts' inbox, or its own account's when All accounts is off. */
  const inboxFor = (accountId?: string): View => (accountId && !together ? { account: accountId } : {})

  /** Opens a message's conversation on its own: Mail shows once it is fetched, and closing it goes back to where it was opened from. */
  function openAlone(message: Summary) {
    const from = section
    lists.mail.openAlone(message, () => showSection('mail'), () => showSection(from))
  }

  /**
   * Opens the conversation of the message with this Message-ID on its own, in `accountId` when known. If the local mail
   * copy doesn't have it, a search of all mail finds it, shown over the inbox (or its `split`).
   */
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
    asking, searching, searchFor, showLabel, goTo, openSearch, openFound, openEvent, searchAsSaid, closeSearch, searchTyped,
    searchAll, cycleInbox, inboxFor, openAlone, openMail,
  }
}
