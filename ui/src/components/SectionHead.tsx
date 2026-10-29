import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type Place = 'title' | 'controls'
type Slots = Record<Place, HTMLElement | null> & { set: (place: Place, el: HTMLElement | null) => void }

const Slots = createContext<Slots | null>(null)

/**
 * The window's head and the section under it: the section shown puts its title and the ways to show it in the head,
 * beside what every section has (search, the palette, the button that makes something new).
 */
export function SectionHeads({ children }: { children: ReactNode }) {
  const [slots, setSlots] = useState<Record<Place, HTMLElement | null>>({ title: null, controls: null })
  const set = useCallback((place: Place, el: HTMLElement | null) => setSlots((s) => (s[place] === el ? s : { ...s, [place]: el })), [])
  return <Slots.Provider value={{ ...slots, set }}>{children}</Slots.Provider>
}

/** Where in the window's head a section's title, or its controls, go. */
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
