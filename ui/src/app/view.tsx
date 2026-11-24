import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import { FEEDS } from '../../../server/mail/listed.ts'
import { useData } from './data'
import { usePlace } from './places'
import { listOf, PEOPLE, sectionOf, type ListId } from './sections'
import { sectionOn, type SectionId } from '../../../server/sections.ts'

/**
 * A list of mail: an account's folder; without `folder`, one account's inbox (or all accounts' inbox without
 * `account`); with `role` and no account, every account's folder with that role (all Sent, say). `split` selects one
 * of an inbox's splits.
 */
export type View = { account?: string; folder?: string; role?: string; split?: string }

/** Identifies the list a view and search show, so what waits for a list (a message to open) can be tied to it. */
export const listKey = (view: View, search: string) => JSON.stringify([view.account ?? null, view.folder ?? null, view.role ?? null, view.split ?? null, search])

/*
 * What the window shows: its section, and for each list, Mail's and Feeds', the view picked in the sidebar and the
 * search typed, which cancel each other. Each section is shown as it was left. The view and search read here are the
 * shown section's (see `listOf`). Read through `useView`.
 */

export type Looking = {
  section: SectionId
  /** Whether the section shown is Feeds, whose view is of the feeds. */
  inFeeds: boolean
  /** Whether the section shown is People. */
  inContacts: boolean
  showSection: (section: SectionId) => void
  view: View
  /** Shows the section the view belongs to, at that view. */
  setView: Dispatch<SetStateAction<View>>
  /** Shows a view picked in the sidebar, which ends its list's search. */
  show: (view: View) => void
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
  // What is typed in the head's search field, in each section that has it there.
  const [searchTexts, setSearchTexts] = useState<Record<SectionId, string | null>>({ mail: null, calendar: null, tasks: null, people: null, feeds: null })
  const list = listOf(section)
  // People's view is always the same; its place is what People's own state keeps (usePeopleList).
  const view = section === 'people' ? PEOPLE : { mail, feeds }[list]
  const search = searches[list]
  const searchText = searchTexts[section]
  const now = useRef({ view, list, section })
  now.current = { view, list, section }

  // A search set right after a section or view goes to that one's list, before the window shows it.
  const showSection = useCallback((id: SectionId) => {
    now.current = { ...now.current, list: listOf(id), section: id }
    setSection(id)
  }, [])
  const setView = useCallback((to: SetStateAction<View>) => {
    const next = typeof to === 'function' ? to(now.current.view) : to
    const shown = sectionOf(next)
    showSection(shown)
    if (shown === 'mail') setMail(next)
    if (shown === 'feeds') setFeeds(next)
  }, [])
  /** Sets the entry of something kept per list or per section that `at` names when it is called. */
  function entryOf<K extends string, T>(set: Dispatch<SetStateAction<Record<K, T>>>, at: () => K): Dispatch<SetStateAction<T>> {
    return (to) => {
      const key = at()
      set((all) => ({ ...all, [key]: typeof to === 'function' ? (to as (was: T) => T)(all[key]) : to }))
    }
  }
  const setSearch = useCallback(entryOf(setSearches, () => now.current.list), [])
  const setSearchText = useCallback(entryOf(setSearchTexts, () => now.current.section), [])
  const show = useCallback((next: View) => {
    setView(next)
    setSearchText(null)
    setSearch('')
  }, [])

  // Mail's search shows in Mail with its words in Mail's field, also when typed in the calendar.
  useEffect(() => {
    if (!searches.mail) return
    setSearchTexts((all) => ({ ...all, mail: searches.mail }))
    showSection('mail')
  }, [searches.mail])
  // A section turned off gives way to Mail.
  useEffect(() => {
    if (!sectionOn(settings, section)) showSection('mail')
  }, [settings, section])

  const viewRole = view.role ?? (view.folder ? roleOf(view.account ?? '', view.folder) : 'inbox')
  const viewKey = listKey(view, search)
  const latestView = useRef(viewKey)
  latestView.current = viewKey
  const lists = useMemo(() => ({ mail: { view: mail, search: searches.mail }, feeds: { view: feeds, search: searches.feeds } }), [mail, feeds, searches])
  const looking = useMemo(
    () => ({ section, inFeeds: section === 'feeds', inContacts: section === 'people', showSection, view, setView, show, lists, searchText, setSearchText, search, setSearch, viewRole, viewKey, latestView }),
    [section, view, lists, searchText, search, viewRole, viewKey],
  )
  return <ViewContext.Provider value={looking}>{children}</ViewContext.Provider>
}
