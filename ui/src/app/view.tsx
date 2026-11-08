import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import type { View } from '../mail/Sidebar'
import { CONTACTS, FEEDS } from '../api'
import { useData } from './data'
import { usePlace } from './places'
import { isApart, listedOf, type Apart, type Listed } from './sections'
import type { SectionId } from '../../../server/sections.ts'

const PEOPLE: View = { account: CONTACTS }

/*
 * What the window shows: its section, and in the list the view picked in the sidebar and the search typed, which
 * cancel each other. Read through `useView`.
 */

export type Looking = {
  /** The section shown: the calendar or Tasks in place of the list, else Mail, People or Feeds by the view's account. */
  section: SectionId
  /** Shows a section where it was left: the calendar or Tasks in place of the list, the others as the list. */
  showSection: (section: SectionId) => void
  /** Shows the list again in place of `apart`, or of whichever of them is shown when it is left out. */
  closeApart: (apart?: Apart) => void
  view: View
  /** Shows the section the view belongs to, at that view. */
  setView: Dispatch<SetStateAction<View>>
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
  const { roleOf } = useData()
  const [listed, setListed] = useState<Listed>('mail')
  const [mail, setMail] = usePlace('mail', {})
  const [feeds, setFeeds] = usePlace('feeds', { account: FEEDS })
  const views: Record<Listed, View> = { mail, feeds, people: PEOPLE }
  const view = views[listed]
  const viewNow = useRef(view)
  viewNow.current = view
  const setView = useCallback((to: SetStateAction<View>) => {
    const next = typeof to === 'function' ? to(viewNow.current) : to
    const section = listedOf(next)
    setListed(section)
    // People's view is always the same; its place is what People's own state keeps (usePeopleList).
    if (section === 'mail') setMail(next)
    if (section === 'feeds') setFeeds(next)
  }, [])
  const [searchText, setSearchText] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const viewRole = view.role ?? (view.folder ? roleOf(view.account ?? '', view.folder) : 'inbox')
  const viewKey = JSON.stringify([view, search])
  const latestView = useRef(viewKey)
  latestView.current = viewKey
  const [apart, setApart] = useState<Apart | null>(null)
  // Picking any other view closes the calendar and Tasks.
  useEffect(() => setApart(null), [viewKey])
  const section = apart ?? listed
  const closeApart = useCallback((which?: Apart) => setApart((shown) => (!which || shown === which ? null : shown)), [])
  const showSection = useCallback((id: SectionId) => (isApart(id) ? setApart(id) : (setApart(null), setListed(id))), [])
  const looking = useMemo(
    () => ({ section, showSection, closeApart, view, setView, searchText, setSearchText, search, setSearch, viewRole, viewKey, latestView }),
    [section, showSection, closeApart, view, searchText, search, viewRole, viewKey],
  )
  return <ViewContext.Provider value={looking}>{children}</ViewContext.Provider>
}
