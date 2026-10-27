import { createContext, useContext, type ReactNode } from 'react'
import { useMailList } from './useMailList'

/*
 * The list of mail shown and the conversation read in it, as `useMailList` keeps them. Every part of the screen that
 * acts on the list, or on the conversation open, reads it here (`useList`) instead of being handed it.
 */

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
