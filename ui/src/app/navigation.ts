import { t } from '../i18n'
import { call, CONTACTS, FEEDS, shortName } from '../api'
import { withRecent } from '../mail/searches'
import { roleName } from '../mail/folders'
import { roleSearch } from '../../../server/mail/foldernames.ts'
import { msOf } from '../calendar/calendar'
import { TOGETHER, type View } from '../mail/Sidebar'
import { sectionOf, showsFeeds, showsPeople, type Section, type SectionId } from './sections'
import type { Overlay } from './shared'
import { useCalendar } from './useCalendar'
import { useMailList } from './useMailList'
import { useTasks } from './useTasks'
import type * as React from 'react'
import type { Account } from '../../../server/api/accounts.js'
import type { Folder, Summary } from '../../../server/api/mail.js'
import type { Found } from '../../../server/api/ai.js'
import type { Settings } from '../../../server/api/settings.js'
import type { Occurrence } from '../../../server/api/calendar.js'

/** Navigation: Go to, cycling inboxes, labels, and search (typed, asked in words, or found by Ask) and leaving it. */
export function appNavigation(scope: AppNavigationScope) {
  const {
    together, setReading, show, settings, setSettings, notify, calendar, tasks, section: shown, view, inContacts, inFeeds,
    accounts, folders, setOverlay, setLeavingSearch, setSearchText, search, openFrom, setAsking, searchFor,
    openThread, besideList, keepOpen, setSearch, setView, saveSettings, recheckSafety
  } = scope
  /** Shows a label's list, as when it is picked in the sidebar. */
  function showLabel(accountId: string, path: string) {
    setReading(false)
    show({ account: accountId, folder: path })
  }

  /** Dismisses a warning permanently: for one message (by Message-ID) or for all mail from a sender (by address). */
  function dismissWarning(how: { messageId: string } | { sender: string }) {
    const changes =
      'sender' in how
        ? { trustedSenders: [...new Set([...(settings.trustedSenders ?? []), how.sender])] }
        : { dismissedWarnings: [...new Set([...(settings.dismissedWarnings ?? []), how.messageId])] }
    setSettings((s) => ({ ...s, ...changes }))
    call('POST /api/settings', changes).then(recheckSafety, (e) => notify(e.message))
  }

  /** A section picked in the rail: when it is the one under the calendar or Tasks, returns to its view; otherwise like G plus its key. */
  function openSection(section: Section) {
    const under = sectionOf(null, view)
    if (under === section.id && shown !== under) return show(view)
    goTo(section.shortcut)
  }

  /** G plus a key: goes to the section or folder role. When several accounts have one, the palette opens filtered to it. */
  function goTo(role: string) {
    if (role === 'calendar') return calendar.openCalendar()
    if (role === 'tasks') return tasks.openTasks()
    if (role === 'inbox') return show(view.account && !inContacts && !inFeeds ? { account: view.account } : {})
    if (role === 'contacts') return showsPeople(settings) && show({ account: CONTACTS })
    if (role === 'feeds') return showsFeeds(settings) && show({ account: FEEDS })
    const candidates = inFeeds ? [FEEDS] : (accounts ?? []).filter((a) => !view.account || inContacts || a.id === view.account).map((a) => a.id)
    // Gmail's Done is not a folder but all mail outside the inbox, listed by role.
    const found = candidates.flatMap((id): View[] =>
      roleSearch(accounts?.find((a) => a.id === id)?.kind, role) ? [{ account: id, role }] : (folders[id] ?? []).filter((f) => f.role === role).map((f) => ({ account: id, folder: f.path })),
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

  function openSearch() {
    setLeavingSearch(false)
    setSearchText(search)
  }

  /** Opens a result of Ask your mail: a message's conversation via the search that found it (so U returns to that search), or an event in the calendar. */
  function openFound(found: Found) {
    setOverlay(null)
    if ('event' in found) return openEvent(found.event)
    openFrom(found.summary, found.query)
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
      // Blur the field like ↵ does on a typed search, so keys act on the results and / edits the search.
      ;(document.activeElement as HTMLElement | null)?.closest('.search-field') && (document.activeElement as HTMLElement).blur()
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

  const short = (a: Account) => shortName(a, accounts ?? [])

  /** Tab and ⇧Tab: cycles through the all-accounts inbox and each account's inbox. Returns false when there is nothing to cycle to. */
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
  calendar: Pick<ReturnType<typeof useCalendar>, 'openCalendar' | 'showEvent'>
  tasks: Pick<ReturnType<typeof useTasks>, 'openTasks'>
  section: SectionId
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
  recheckSafety: () => void
}
