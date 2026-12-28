import { useRef, useState, type ReactNode } from 'react'
import { menuPlace, type MenuPlace } from '../components/ContextMenu'
import { useMeasured } from '../useMeasured'
import { displayName } from '../../../server/text/addresses.ts'
import { useAsked } from '../useCalled'
import type { Bodies } from './bodies'
import { t, tx } from '../i18n'
import { titled, useKey } from '../keys'
import type { Person } from '../../../server/api/person.ts'
import type { Summary } from '../../../server/api/mail.ts'
import { phrase } from '../../../server/text/i18n.ts'

export type Field = 'to' | 'cc' | 'bcc' | 'delivered'
export const FIELDS: Field[] = ['to', 'cc', 'bcc', 'delivered']

export const recipientName = (person: Person, isOwn: (p: Person) => boolean) => (isOwn(person) ? t('me') : displayName(person))

export const senderName = (person: Person, isOwn: (p: Person) => boolean) => (isOwn(person) ? t('Me') : displayName(person))

type PersonActions = { isOwn: (p: Person) => boolean; onPerson?: (person: Person) => void; onPersonMenu?: (person: Person, at: MenuPlace) => void }

export function Named({ person, onPerson, onMenu, title, children }: { person: Person; onPerson?: (person: Person) => void; onMenu?: (person: Person, at: MenuPlace) => void; title?: string; children: ReactNode }) {
  if (!onPerson || !person.address) return <span title={title}>{children}</span>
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
          onMenu(person, menuPlace(e))
        })
      }
    >
      {children}
    </button>
  )
}

export function Recipients({ summary, bodies, version, unfolded, onToggle, ...actions }: PersonActions & { summary: Summary; bodies: Bodies; version?: unknown; unfolded: (field: Field) => boolean; onToggle: (field: Field) => void }) {
  const [read, setRead] = useState(() => bodies.ready(summary))
  useAsked(() => bodies.get(summary), [summary.id, version], setRead)
  const people: Record<Field, Person[]> = { to: summary.to, cc: read?.cc ?? [], bcc: read?.bcc ?? [], delivered: read?.deliveredTo ? [read.deliveredTo] : [] }
  return (
    <>
      {!summary.to.length && <div className="muted small">{tx('to {people}', { people: t('undisclosed recipients') })}</div>}
      {FIELDS.map((field) => people[field].length > 0 && <RecipientLine key={field} field={field} people={people[field]} open={unfolded(field)} onToggle={() => onToggle(field)} {...actions} />)}
    </>
  )
}

const LABELS: Record<Field, string> = { to: phrase('to {people}'), cc: phrase('cc {people}'), bcc: phrase('bcc {people}'), delivered: phrase('delivered to {people}') }
const COUNT_WIDTH_UNMEASURED = 32
const SPACE = 4

function RecipientLine({ field, people, open, onToggle, isOwn, onPerson, onPersonMenu }: PersonActions & { field: Field; people: Person[]; open: boolean; onToggle: () => void }) {
  const line = useRef<HTMLDivElement>(null)
  const names = useRef<HTMLSpanElement>(null)
  const count = useRef<HTMLButtonElement>(null)
  const [fit, setFit] = useState<{ shown: number; width?: number }>({ shown: people.length })
  const [over, setOver] = useState(false)

  useMeasured(
    line,
    (box) => {
      const list = names.current
      if (!list || !box.clientWidth) return
      const persons = [...list.querySelectorAll<HTMLElement>('.recipients-person')]
      const room = box.clientWidth - list.offsetLeft
      const ends = persons.map((p) => p.offsetLeft + p.offsetWidth)
      const widths = persons.reduce((sum, p) => sum + p.offsetWidth, 0) + (persons.length - 1) * SPACE
      const overflows = widths > room + 1
      setOver(overflows)
      const left = room - (count.current?.offsetWidth || COUNT_WIDTH_UNMEASURED) - SPACE
      const next = overflows ? Math.max(1, ends.filter((end) => end <= left).length) : people.length
      const width = overflows ? ends[next - 1] : undefined
      setFit((was) => (was.shown === next && was.width === width ? was : { shown: next, width }))
    },
    [people, open],
  )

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
            <Named person={p} onPerson={isOwn(p) ? undefined : onPerson} onMenu={onPersonMenu} title={p.address}>
              {recipientName(p, isOwn)}
            </Named>
            {i < people.length - 1 && <span className={folded && i === fit.shown - 1 ? 'recipients-comma' : undefined}>,</span>}
          </span>
        )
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
