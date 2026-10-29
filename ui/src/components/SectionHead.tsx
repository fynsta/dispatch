import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type Place = 'title' | 'actions' | 'controls' | 'search'
type Slots = Record<Place, HTMLElement | null> & { set: (place: Place, el: HTMLElement | null) => void }

const Slots = createContext<Slots | null>(null)

/**
 * The window's head and the section under it: the section shown puts its title, what is done to what is picked in it,
 * the ways to show it and its search field in the head, beside what every section has (the palette, the button that
 * makes something new).
 */
export function SectionHeads({ children }: { children: ReactNode }) {
  const [slots, setSlots] = useState<Record<Place, HTMLElement | null>>({ title: null, actions: null, controls: null, search: null })
  const set = useCallback((place: Place, el: HTMLElement | null) => setSlots((s) => (s[place] === el ? s : { ...s, [place]: el })), [])
  return <Slots.Provider value={{ ...slots, set }}>{children}</Slots.Provider>
}

/** Where in the window's head a section's title, its actions, its controls or its search field go. */
export function HeadSlot({ place }: { place: Place }) {
  const set = useContext(Slots)?.set
  const ref = useCallback((el: HTMLDivElement | null) => set?.(place, el), [set, place])
  return <div className={`section-head-${place}`} ref={ref} />
}

/** A section's title, with what it shows in muted words after it, and its controls; in the window's head where there is one. */
export function SectionHead({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  const slots = useContext(Slots)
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

/**
 * What is done to the thing picked in a section, a task, an event or a person, in the window's head after the title, as
 * Mail's are for the conversation read; where there is no head, where it stands.
 */
export function HeadActions({ label, children }: { label: string; children: ReactNode }) {
  const slot = useContext(Slots)?.actions
  const actions = (
    <div className="actions" role="toolbar" aria-label={label}>
      {children}
    </div>
  )
  return slot ? createPortal(actions, slot) : actions
}

/** A section's search field, in the window's head where Mail's is; where there is no head, where it stands. */
export function HeadSearch({ children }: { children: ReactNode }) {
  const slot = useContext(Slots)?.search
  return slot ? createPortal(children, slot) : <>{children}</>
}
