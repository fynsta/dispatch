import { createContext, useContext, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react'
import type { View } from '../mail/Sidebar'
import { useData } from './data'

/*
 * Which list the window shows: the view picked in the sidebar and the search typed, which cancel each other.
 * Read through `useView`.
 */

export type Looking = {
  view: View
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
  const [view, setView] = useState<View>({})
  const [searchText, setSearchText] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const viewRole = view.role ?? (view.folder ? roleOf(view.account ?? '', view.folder) : 'inbox')
  const viewKey = JSON.stringify([view, search])
  const latestView = useRef(viewKey)
  latestView.current = viewKey
  return <ViewContext.Provider value={{ view, setView, searchText, setSearchText, search, setSearch, viewRole, viewKey, latestView }}>{children}</ViewContext.Provider>
}
