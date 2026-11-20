import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { displayName } from '../../../server/text/addresses.ts'
import { useAsked } from '../useCalled'
import type { Bodies } from './bodies'
import { t, tx } from '../i18n'
import { titled, useKey } from '../keys'
import type { Person, Summary } from '../../../server/api/mail.js'
import { phrase } from '../../../server/text/i18n.ts'

export type Field = 'to' | 'cc' | 'bcc'
export const FIELDS: Field[] = ['to', 'cc', 'bcc']

/** Someone as a line of who a message went to names them: the user as "me". */
export const recipientName = (person: Person, own: (p: Person) => boolean) => (own(person) ? t('me') : displayName(person))

/** Someone as a message's sender or a row names them: the user as "Me". */
export const senderName = (person: Person, own: (p: Person) => boolean) => (own(person) ? t('Me') : displayName(person))

type PersonActions = { own: (p: Person) => boolean; onPerson?: (person: Person) => void; onPersonMenu?: (person: Person, at: { x: number; y: number }) => void }

/** A name in a message header: clicking opens the person panel, right-click their menu. */
export function Named({ person, onPerson, onMenu, title, children }: { person: Person; onPerson?: (person: Person) => void; onMenu?: (person: Person, at: { x: number; y: number }) => void; title?: string; children: ReactNode }) {
  if (!onPerson || !person.address) return <>{children}</>
  return (
    <button
      className="person-name"
      title={title ?? t('About {name}', { name: displayName(person) })}
      onClick={(e) => (e.stopPropagation(), onPerson(person))}
      onContextMenu={
        onMenu &&
        ((e) => {
          e.preventDefault()
          e.stopPropagation()
          onMenu(person, { x: e.clientX, y: e.clientY })
        })
      }
    >
      {children}
    </button>
  )
}

/** A message's To, Cc and Bcc, one line each; Cc and Bcc appear once the full header has loaded. `unfolded` says which lines show everyone; `onToggle` folds or unfolds one. */
export function Recipients({ summary, bodies, version, unfolded, onToggle, ...actions }: PersonActions & { summary: Summary; bodies: Bodies; version?: unknown; unfolded: (field: Field) => boolean; onToggle: (field: Field) => void }) {
  const [copied, setCopied] = useState(() => {
    const m = bodies.ready(summary)
    return { cc: m?.cc ?? [], bcc: m?.bcc ?? [] }
  })
  useAsked(() => bodies.get(summary), [summary.id, version], (m) => setCopied({ cc: m.cc ?? [], bcc: m.bcc ?? [] }))
  const people: Record<Field, Person[]> = { to: summary.to, ...copied }
  return (
    <>
      {!summary.to.length && <div className="muted small">{tx('to {people}', { people: t('undisclosed recipients') })}</div>}
      {FIELDS.map((field) => people[field].length > 0 && <RecipientLine key={field} field={field} people={people[field]} open={unfolded(field)} onToggle={() => onToggle(field)} {...actions} />)}
    </>
  )
}

const LABELS: Record<Field, string> = { to: phrase('to {people}'), cc: phrase('cc {people}'), bcc: phrase('bcc {people}') }
// Width in px reserved for the "+n" count until it is measured, and the gap between names.
const COUNT_WIDTH = 32
const SPACE = 4

/** One field's people on one line: as many whole names as fit, then a "+n" count that unfolds the line to show everyone (and folds it again). */
function RecipientLine({ field, people, open, onToggle, own, onPerson, onPersonMenu }: PersonActions & { field: Field; people: Person[]; open: boolean; onToggle: () => void }) {
  const line = useRef<HTMLDivElement>(null)
  const names = useRef<HTMLSpanElement>(null)
  const count = useRef<HTMLButtonElement>(null)
  // How many names fit when folded and their total width; all names and no width when everything fits.
  const [fit, setFit] = useState<{ shown: number; width?: number }>({ shown: people.length })
  const [over, setOver] = useState(false)

  useLayoutEffect(() => {
    const box = line.current
    const list = names.current
    if (!box || !list) return
    // Each name keeps its width whether folded or wrapped, so the measurement is the same either way.
    function measure() {
      // Not laid out (for instance while hidden): nothing to fit.
      if (!box!.clientWidth) return
      const persons = [...list!.querySelectorAll<HTMLElement>('.recipients-person')]
      const room = box!.clientWidth - list!.offsetLeft
      const ends = persons.map((p) => p.offsetLeft + p.offsetWidth)
      const widths = persons.reduce((sum, p) => sum + p.offsetWidth, 0) + (persons.length - 1) * SPACE
      const overflows = widths > room + 1
      setOver(overflows)
      const left = room - (count.current?.offsetWidth || COUNT_WIDTH) - SPACE
      const next = overflows ? Math.max(1, ends.filter((end) => end <= left).length) : people.length
      const width = overflows ? ends[next - 1] : undefined
      setFit((was) => (was.shown === next && was.width === width ? was : { shown: next, width }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [people, open])

  const key = useKey()
  const folded = over && !open
  const more = over && (
    <button ref={count} className="recipients-count" aria-expanded={open} title={titled(open ? t('Fewer recipients') : t('All recipients'), key('recipients'))} onClick={(e) => (e.stopPropagation(), onToggle())}>
      {open ? t('Fewer') : `+${people.length - fit.shown}`}
    </button>
  )
  const list = (
    <span ref={names} className="recipients-names" style={folded && fit.width ? { width: fit.width } : undefined}>
      {people.map((p, i) => {
        const person = (
          <span className="recipients-person" style={folded && i >= fit.shown ? { visibility: 'hidden' } : undefined}>
            <Named person={p} onPerson={own(p) ? undefined : onPerson} onMenu={onPersonMenu} title={p.address}>
              {recipientName(p, own)}
            </Named>
            {i < people.length - 1 && <span className={folded && i === fit.shown - 1 ? 'recipients-comma' : undefined}>,</span>}
          </span>
        )
        // When unfolded, the "Fewer" button stays on the last name's line.
        return (
          <span key={`${p.address}${i}`}>
            {i > 0 && ' '}
            {open && i === people.length - 1 ? <span className="recipients-last">{person}{more}</span> : person}
          </span>
        )
      })}
    </span>
  )
  return (
    <div ref={line} className={`muted small recipients-line${open && over ? ' open' : ''}`}>
      {tx(LABELS[field], { people: list })}
      {!open && more}
    </div>
  )
}
