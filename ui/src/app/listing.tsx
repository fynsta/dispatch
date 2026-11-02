import { createContext, useContext, type ReactNode } from 'react'
import { useMailList } from './useMailList'

/* Context for the mail list and open conversation kept by `useMailList`; read through `useList`. */

export type Listing = ReturnType<typeof useMailList>

const ListContext = createContext<Listing | null>(null)

export function useList(): Listing {
  const list = useContext(ListContext)
  if (!list) throw new Error('useList is used outside ListProvider')
  return list
}

export function ListProvider({ children }: { children: ReactNode }) {
  return <ListContext.Provider value={useMailList()}>{children}</ListContext.Provider>
}
