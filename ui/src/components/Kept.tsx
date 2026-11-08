import { createContext, useContext, useRef, type ReactNode } from 'react'

const Shown = createContext(true)

/** Whether the page this is in is the one shown, rather than one kept hidden under it or in another section. */
export const usePageShown = () => useContext(Shown)

/**
 * Pages kept on top of each other, `page` being the one for `shown`: each page last shown stays, hidden and not drawn
 * again, and comes back as it was left, scrolled where it was and with what was typed in it. Pages in `drop` are let go.
 */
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
