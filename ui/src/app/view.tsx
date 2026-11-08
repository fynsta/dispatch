import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import type { View } from '../mail/Sidebar'
import { CONTACTS, FEEDS } from '../api'
import { useData } from './data'
import { usePlace } from './places'
import { listOf, sectionOf, type ListId } from './sections'
import { sectionOn, type SectionId } from '../../../server/sections.ts'

const PEOPLE: View = { account: CONTACTS }

/*
 * What the window shows: its section, and for each list, Mail's and Feeds', the view picked in the sidebar and the
 * search typed, which cancel each other. Each section is shown as it was left. The view and search read here are the
 * shown section's (see `listOf`). Read through `useView`.
 */

export type Looking = {
  section: SectionId
  showSection: (section: SectionId) => void
  view: View
  /** Shows the section the view belongs to, at that view. */
  setView: Dispatch<SetStateAction<View>>
  /** Each list's view and search, shown or not. */
  lists: Record<ListId, { view: View; search: string }>
  /** Contents of the search box; null while it is closed. */
  searchText: string | null
  setSearchText: Dispatch<SetStateAction<string | null>>
  /** The search whose results the list shows; '' for none. */
  search: string
  setSearch: Dispatch<SetStateAction<string>>
  /** The view's folder role: 'inbox', the folder's role, or null for a folder without one. */
  viewRole: string | null
  /** View and search as one string; changes whenever the shown list does. */
  viewKey: string
  /** Always the current viewKey, for async work that finishes after the view changed. */
  latestView: RefObject<string>
}

const ViewContext = createContext<Looking | null>(null)

export function useView(): Looking {
  const looking = useContext(ViewContext)
  if (!looking) throw new Error('useView is used outside ViewProvider')
  return looking
}

export function ViewProvider({ children }: { children: ReactNode }) {
  const { roleOf, settings } = useData()
  const [section, setSection] = useState<SectionId>('mail')
  const [mail, setMail] = usePlace('mail', {})
  const [feeds, setFeeds] = usePlace('feeds', { account: FEEDS })
  const [searches, setSearches] = useState<Record<ListId, string>>({ mail: '', feeds: '' })
  const [searchTexts, setSearchTexts] = useState<Record<ListId, string | null>>({ mail: null, feeds: null })
  const list = listOf(section)
  // People's view is always the same; its place is what People's own state keeps (usePeopleList).
  const view = section === 'people' ? PEOPLE : { mail, feeds }[list]
  const search = searches[list]
  const searchText = searchTexts[list]
  const now = useRef({ view, list })
  now.current = { view, list }

  // A search set right after a section or view goes to that one's list, before the window shows it.
  const showSection = useCallback((id: SectionId) => {
    now.current.list = listOf(id)
    setSection(id)
  }, [])
  const setView = useCallback((to: SetStateAction<View>) => {
    const next = typeof to === 'function' ? to(now.current.view) : to
    const shown = sectionOf(next)
    showSection(shown)
    if (shown === 'mail') setMail(next)
    if (shown === 'feeds') setFeeds(next)
  }, [])
  /** Sets something kept per list, for the list of the section shown. */
  function ofList<T>(set: Dispatch<SetStateAction<Record<ListId, T>>>): Dispatch<SetStateAction<T>> {
    return (to) => {
      const at = now.current.list
      set((all) => ({ ...all, [at]: typeof to === 'function' ? (to as (was: T) => T)(all[at]) : to }))
    }
  }
  const setSearch = useCallback(ofList(setSearches), [])
  const setSearchText = useCallback(ofList(setSearchTexts), [])

  // Mail's search shows in Mail, also when typed in the calendar.
  useEffect(() => {
    if (searches.mail) showSection('mail')
  }, [searches.mail])
  // A section turned off gives way to Mail.
  useEffect(() => {
    if (!sectionOn(settings, section)) showSection('mail')
  }, [settings, section])

  const viewRole = view.role ?? (view.folder ? roleOf(view.account ?? '', view.folder) : 'inbox')
  const viewKey = JSON.stringify([view, search])
  const latestView = useRef(viewKey)
  latestView.current = viewKey
  const lists = useMemo(() => ({ mail: { view: mail, search: searches.mail }, feeds: { view: feeds, search: searches.feeds } }), [mail, feeds, searches])
  const looking = useMemo(
    () => ({ section, showSection, view, setView, lists, searchText, setSearchText, search, setSearch, viewRole, viewKey, latestView }),
    [section, view, lists, searchText, search, viewRole, viewKey],
  )
  return <ViewContext.Provider value={looking}>{children}</ViewContext.Provider>
}
