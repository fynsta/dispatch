import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import { FEEDS } from '../../../server/mail/listed.ts'
import { useData } from './data'
import { usePlace } from './places'
import { listOf, type ListId } from './sections'
import { PEOPLE, sectionOf, type View } from '../mail/view'
import { sectionOn, type SectionId } from '../../../server/sections.ts'
import type { SearchScope } from '../../../server/api/settings.ts'
import type { View as MailView } from '../../../server/api/mail.ts'

export const listKey = (view: View, search: string) => JSON.stringify([view.account ?? null, view.folder ?? null, view.role ?? null, view.split ?? null, view.label ?? null, search])

export const searchedView = (view: View, search: string): MailView => ({ account: view.account, folder: view.folder, role: view.role, split: view.split, label: view.label, q: search || undefined })

export type Looking = {
  section: SectionId
  inFeeds: boolean
  inContacts: boolean
  showSection: (section: SectionId) => void
  view: View
  setView: Dispatch<SetStateAction<View>>
  show: (view: View) => void
  lists: Record<ListId, { view: View; search: string }>
  searchText: string | null
  setSearchText: Dispatch<SetStateAction<string | null>>
  search: string
  setSearch: Dispatch<SetStateAction<string>>
  scope: SearchScope
  setScope: Dispatch<SetStateAction<SearchScope>>
  viewRole: string | null
  viewKey: string
  latestView: RefObject<string>
}

const ViewContext = createContext<Looking | null>(null)

export function useView(): Looking {
  const looking = useContext(ViewContext)
  if (!looking) throw new Error('useView is used outside ViewProvider')
  return looking
}

export function ViewProvider({ children }: { children: ReactNode }) {
  const { folders, settings } = useData()
  const [section, setSection] = useState<SectionId>('mail')
  const [mail, setMail] = usePlace('mail', {})
  const [feeds, setFeeds] = usePlace('feeds', { account: FEEDS })
  const [searches, setSearches] = useState<Record<ListId, string>>({ mail: '', feeds: '' })
  const [searchTexts, setSearchTexts] = useState<Record<SectionId, string | null>>({ mail: null, calendar: null, tasks: null, people: null, feeds: null })
  const list = listOf(section)
  const view = section === 'people' ? PEOPLE : { mail, feeds }[list]
  const search = searches[list]
  const searchText = searchTexts[section]
  const [scope, setScope] = useState<SearchScope>('all')
  useEffect(() => {
    if (!searches.mail && searchTexts[section] === null) setScope('all')
  }, [searches.mail, searchTexts, section])
  const now = useRef({ view, list, section })
  now.current = { view, list, section }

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

  useEffect(() => {
    if (!searches.mail) return
    setSearchTexts((all) => ({ ...all, mail: searches.mail }))
    showSection('mail')
  }, [searches.mail])
  useEffect(() => {
    if (!sectionOn(settings, section)) showSection('mail')
  }, [settings, section])

  const viewRole = view.role ?? (view.folder ? (folders[view.account ?? '']?.roleOf(view.folder) ?? null) : view.label ? null : 'inbox')
  const viewKey = listKey(view, search)
  const latestView = useRef(viewKey)
  latestView.current = viewKey
  const lists = useMemo(() => ({ mail: { view: mail, search: searches.mail }, feeds: { view: feeds, search: searches.feeds } }), [mail, feeds, searches])
  const looking = useMemo(
    () => ({ section, inFeeds: section === 'feeds', inContacts: section === 'people', showSection, view, setView, show, lists, searchText, setSearchText, search, setSearch, scope, setScope, viewRole, viewKey, latestView }),
    [section, view, lists, searchText, search, scope, viewRole, viewKey],
  )
  return <ViewContext.Provider value={looking}>{children}</ViewContext.Provider>
}
