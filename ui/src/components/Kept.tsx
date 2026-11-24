import { createContext, useContext, useRef, type ReactNode } from 'react'

const Shown = createContext(true)

export const usePageShown = () => useContext(Shown)

export function Kept({ shown, page, drop = [] }: { shown: string; page: ReactNode; drop?: string[] }) {
  const pages = useRef(new Map<string, ReactNode>())
  for (const key of drop) pages.current.delete(key)
  pages.current.set(shown, page)
  return [...pages.current].map(([key, kept]) => (
    <div key={key} className="kept-page" hidden={key !== shown}>
      <Shown.Provider value={key === shown}>{kept}</Shown.Provider>
    </div>
  ))
}
