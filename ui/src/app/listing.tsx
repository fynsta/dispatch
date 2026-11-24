import { createContext, useContext, type ReactNode } from 'react'
import { useMailList } from './useMailList'
import { listOf, type ListId } from './sections'
import { useView } from './view'

export type Listing = ReturnType<typeof useMailList>

const ListsContext = createContext<Record<ListId, Listing> | null>(null)

export function useLists(): Record<ListId, Listing> {
  const lists = useContext(ListsContext)
  if (!lists) throw new Error('useLists is used outside ListProvider')
  return lists
}

export function useList(): Listing {
  return useLists()[listOf(useView().section)]
}

export function ListProvider({ children }: { children: ReactNode }) {
  const { section, lists } = useView()
  const mail = useMailList(lists.mail.view, lists.mail.search, section === 'mail')
  const feeds = useMailList(lists.feeds.view, lists.feeds.search, section === 'feeds')
  return <ListsContext.Provider value={{ mail, feeds }}>{children}</ListsContext.Provider>
}
