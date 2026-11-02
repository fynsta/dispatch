import { t } from '../i18n'
import { call, CONTACTS, FEEDS, shortName, type Account, type Folder, type Found, type Settings, type Summary } from '../api'
import { withRecent } from '../mail/searches'
import { roleName } from '../mail/folders'
import { roleSearch } from '../../../server/mail/foldernames.ts'
import { msOf, type Occurrence } from '../calendar/calendar'
import { TOGETHER, type View } from '../mail/Sidebar'
import { sectionOf, showsFeeds, showsPeople, type Section } from './sections'
import type { Overlay } from './shared'
import { useCalendar } from './useCalendar'
import { useMailList } from './useMailList'
import { useTasks } from './useTasks'
import type * as React from 'react'

/** Going places: Go to, the inboxes in turn, labels, and searching, typed, said or found by Ask, and leaving it. */
export function appNavigation(scope: AppNavigationScope) {
  const {
    together, setReading, show, settings, setSettings, notify, calendar, tasks, view, inContacts, inFeeds,
    accounts, folders, setOverlay, setLeavingSearch, setSearchText, search, openFrom, setAsking, searchFor,
    openThread, besideList, keepOpen, setSearch, setView, saveSettings
  } = scope
  /** A label clicked in the list or the reader: its list, as the sidebar shows it. */
  function showLabel(accountId: string, path: string) {
    setReading(false)
    show({ account: accountId, folder: path })
  }

  /** A message's warning dismissed for good: for it alone, by its Message-ID, or for its sender's mail, by their address. */
  function dismissWarning(how: { messageId: string } | { sender: string }) {
    const changes =
      'sender' in how
        ? { trustedSenders: [...new Set([...(settings.trustedSenders ?? []), how.sender])] }
        : { dismissedWarnings: [...new Set([...(settings.dismissedWarnings ?? []), how.messageId])] }
    setSettings((s) => ({ ...s, ...changes }))
    call('POST /api/settings', changes).catch((e) => notify(e.message))
  }

  /**
   * A section picked in the rail: Mail, the feeds or People where they were left, under the calendar or Tasks; else where
   * G and its key go.
   */
  function openSection(section: Section) {
    const under = sectionOf(false, false, view)
    if (under === section.id && (calendar.calendarOpen || tasks.tasksOpen)) return show(view)
    goTo(section.shortcut)
  }

  /** G and a key, as the sidebar picks: with several accounts a folder has to be picked per account, so the palette opens filtered to it. */
  function goTo(role: string) {
    if (role === 'calendar') return calendar.openCalendar()
    if (role === 'tasks') return tasks.openTasks()
    if (role === 'inbox') return show(view.account && !inContacts && !inFeeds ? { account: view.account } : {})
    if (role === 'contacts') return showsPeople(settings) && show({ account: CONTACTS })
    if (role === 'feeds') return showsFeeds(settings) && show({ account: FEEDS })
    const candidates = inFeeds ? [FEEDS] : (accounts ?? []).filter((a) => !view.account || inContacts || a.id === view.account).map((a) => a.id)
    // Gmail's Done is no folder but its mail out of the inbox, listed by its role.
    const found = candidates.flatMap((id): View[] =>
      roleSearch(accounts?.find((a) => a.id === id)?.kind, role) ? [{ account: id, role }] : (folders[id] ?? []).filter((f) => f.role === role).map((f) => ({ account: id, folder: f.path })),
    )
    // Starred of several accounts, where some have no folder for it, is all their starred mail together: Gmail's folder
    // and the others' starred mail wherever it is.
    if (role === 'starred' && !inFeeds && candidates.length > 1 && found.length < candidates.length) show({ role })
    else if (found.length === 1) show(found[0])
    // From All accounts, theirs together, where it has it.
    else if (found.length > 1 && together && !inFeeds && (!view.account || inContacts) && TOGETHER.includes(role)) show({ role })
    // The palette finds folders by the names it shows them by.
    else if (found.length > 1) setOverlay({ name: 'palette', text: roleName(role) })
    // Starred, where the host has no folder for it, is the account's starred mail wherever it is; Snoozed, before the first
    // snooze makes it, is empty.
    else if (!inFeeds && ['starred', 'snoozed'].includes(role)) show(candidates.length === 1 ? { account: candidates[0], role } : { role })
    else notify(t('There is no {folder} folder.', { folder: roleName(role) }))
  }

  function openSearch() {
    setLeavingSearch(false)
    setSearchText(search)
  }

  /** A message Ask your mail answered from: its conversation, found by the search that found it, so U goes back to that; an event, in the calendar. */
  function openFound(found: Found) {
    setOverlay(null)
    if ('event' in found) return openEvent(found.event)
    openFrom(found.summary, found.query)
  }

  /** An event a search found, open in the calendar on its day. */
  const openEvent = (o: Occurrence) => calendar.showEvent(new Date(msOf(o.start)), o.id)

  /** Search as you'd say it: `?` and words become one search in Dispatch's words, which the field then shows. */
  async function searchAsSaid(text: string) {
    setAsking(true)
    try {
      const { query } = await call('POST /api/ai/query', { text })
      leaveContacts()
      searchFor(query)
      // As after ↵ on a search typed: the keys go to what it found, and / changes it.
      ;(document.activeElement as HTMLElement | null)?.closest('.search-field') && (document.activeElement as HTMLElement).blur()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setAsking(false)
    }
  }

  /**
   * Ends the search, back to the list it searched. A conversation read from what it found stays open: with the list
   * beside it, if that list has it too; otherwise the search ends as the conversation is left.
   */
  function closeSearch() {
    setSearchText(null)
    if (openThread && search && !besideList) return setLeavingSearch(true)
    keepOpen.current = openThread && search ? openThread.latest : null
    setLeavingSearch(false)
    setSearch('')
  }

  /** People lists people, not mail: a search from there looks through all mail, as one from the calendar or Tasks does. */
  function leaveContacts() {
    if (inContacts) setView({})
  }

  /** A search typed, or picked from the recent ones: it searches, and is the newest of the recent searches. */
  function searchTyped(query: string) {
    setLeavingSearch(false)
    leaveContacts()
    setSearch(query)
    if (query) saveSettings({ recentSearches: withRecent(settings.recentSearches ?? [], query) })
  }

  /** ⌘↵ in a section's own search: the words searched for in all mail and events, shown in the field there. */
  function searchAll(query: string) {
    setSearchText(query)
    searchTyped(query)
  }

  const short = (a: Account) => shortName(a, accounts ?? [])

  /** Tab and ⇧Tab: the inbox of all accounts, then each account's, and round. Says whether there was one to go to. */
  function cycleInbox(delta: number): boolean {
    if (view.folder || view.role || search || !accounts || accounts.length < 2) return false
    const inboxes: View[] = [...(together ? [{}] : []), ...accounts.map((a) => ({ account: a.id }))]
    const at = inboxes.findIndex((v) => v.account === view.account)
    if (at < 0) return false
    setView(inboxes[(at + delta + inboxes.length) % inboxes.length])
    return true
  }
  return { showLabel, dismissWarning, goTo, openSection, openSearch, openFound, openEvent, searchAsSaid, closeSearch, searchTyped, searchAll, short, cycleInbox }
}

export type AppNavigationScope = {
  together: boolean
  setReading: ReturnType<typeof useMailList>['setReading']
  show: (next: View) => void
  settings: Settings
  setSettings: React.Dispatch<React.SetStateAction<Settings>>
  notify: (text: string, undo?: boolean, duration?: number) => void
  calendar: ReturnType<typeof useCalendar>
  tasks: ReturnType<typeof useTasks>
  view: View
  inContacts: boolean
  inFeeds: boolean
  accounts: Account[] | null
  folders: Record<string, Folder[]>
  setOverlay: React.Dispatch<React.SetStateAction<Overlay>>
  setLeavingSearch: React.Dispatch<React.SetStateAction<boolean>>
  setSearchText: React.Dispatch<React.SetStateAction<string | null>>
  search: string
  openFrom: (summary: Summary, query: string) => void
  setAsking: React.Dispatch<React.SetStateAction<boolean>>
  searchFor: (text: string) => void
  openThread: ReturnType<typeof useMailList>['openThread']
  besideList: boolean
  keepOpen: ReturnType<typeof useMailList>['keepOpen']
  setSearch: React.Dispatch<React.SetStateAction<string>>
  setView: React.Dispatch<React.SetStateAction<View>>
  saveSettings: (changes: Partial<Settings>) => void
}
