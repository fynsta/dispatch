import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePageShown } from './Kept'

type Place = 'title' | 'actions' | 'controls' | 'search'
type Slots = Record<Place, HTMLElement | null> & { set: (place: Place, el: HTMLElement | null) => void }

const Slots = createContext<Slots | null>(null)

/** Provides the window head's slots; the visible section portals its title, actions, controls and search into them. */
export function SectionHeads({ children }: { children: ReactNode }) {
  const [slots, setSlots] = useState<Record<Place, HTMLElement | null>>({ title: null, actions: null, controls: null, search: null })
  const set = useCallback((place: Place, el: HTMLElement | null) => setSlots((s) => (s[place] === el ? s : { ...s, [place]: el })), [])
  return <Slots.Provider value={{ ...slots, set }}>{children}</Slots.Provider>
}

export function HeadSlot({ place }: { place: Place }) {
  const set = useContext(Slots)?.set
  const ref = useCallback((el: HTMLDivElement | null) => set?.(place, el), [set, place])
  return <div className={`section-head-${place}`} ref={ref} />
}

/**
 * A section's title with a muted subtitle, plus its controls. Portals into the window head when there is one; a page
 * kept hidden puts nothing there.
 */
export function SectionHead({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  const slots = useContext(Slots)
  if (!usePageShown()) return null
  const heading = (
    <h1 className="section-head-heading">
      {title}
      {subtitle && <> <span className="muted">{subtitle}</span></>}
    </h1>
  )
  if (!slots) return <header className="section-head">{heading}{children}</header>
  return (
    <>
      {slots.title && createPortal(heading, slots.title)}
      {slots.controls && children && createPortal(children, slots.controls)}
    </>
  )
}

/** Toolbar of actions on the selected task, event or person; portals into the window head, else renders in place. */
export function HeadActions({ label, children }: { label: string; children: ReactNode }) {
  const slot = useContext(Slots)?.actions
  if (!usePageShown()) return null
  const actions = (
    <div className="actions" role="toolbar" aria-label={label}>
      {children}
    </div>
  )
  return slot ? createPortal(actions, slot) : actions
}

/** Portals a section's search field into the window head, else renders in place. */
export function HeadSearch({ children }: { children: ReactNode }) {
  const slot = useContext(Slots)?.search
  if (!usePageShown()) return null
  return slot ? createPortal(children, slot) : <>{children}</>
}
