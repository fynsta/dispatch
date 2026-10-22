import { Ellipsis, Search } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { displayName, type Correspondent } from './api'
import { t } from './i18n'
import { shortDate } from './MessageList'
import { Avatar } from './Reader'
import { Empty } from './EmptyArt'

/** The contacts whose name, address or organisation has every word of `filter`, in the order they came. */
export function filterContacts(contacts: Correspondent[], filter: string) {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return contacts
  return contacts.filter((c) => {
    const text = [c.name, c.address, c.organization, c.domain].filter(Boolean).join(' ').toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

type Props = {
  /** null until /api/people answers. */
  contacts: Correspondent[] | null
  /** All of them, before the filter, to tell an empty filter from no contacts at all. */
  total: number
  filter: string
  index: number
  field: RefObject<HTMLInputElement | null>
  onFilter: (filter: string) => void
  onSelect: (index: number) => void
  /** ↵ or a double click: all mail with them. */
  onOpen: (contact: Correspondent) => void
  /** A right-click or the … on a row: what can be done with them, at the pointer. */
  onMenu: (contact: Correspondent, at: { x: number; y: number }) => void
}

/**
 * People, in the sidebar: everyone you have mail with, the last you wrote with first, and your saved contacts; the one picked shows in the person panel
 * beside. Typing filters them by name, address and organisation, and adds whom the company directories have for it.
 */
export function Contacts({ contacts, total, filter, index, field, onFilter, onSelect, onOpen, onMenu }: Props) {
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  // In the field, ↑ and ↓ still go through the list, ↵ opens the one picked, and Esc clears the filter, then leaves the field.
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step && contacts?.length) onSelect(Math.min(Math.max(index + step, 0), contacts.length - 1))
    else if (e.key === 'Enter' && contacts?.[index]) onOpen(contacts[index])
    else if (e.key === 'Escape') filter ? onFilter('') : e.currentTarget.blur()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const menu = (contact: Correspondent, i: number) => (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    e.stopPropagation()
    onSelect(i)
    const box = e.currentTarget.getBoundingClientRect()
    onMenu(contact, e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: box.left, y: box.bottom + 4 })
  }

  return (
    <div className="contacts">
      <label className="contacts-filter">
        <Search size={15} />
        <input ref={field} aria-label={t('Find someone')} placeholder={t('Find someone by name, address or organisation')} value={filter} onChange={(e) => onFilter(e.target.value)} onKeyDown={onKey} />
      </label>
      {!contacts ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : !contacts.length ? (
        <Empty kind={total ? 'search' : 'people'}>{total ? t('Nobody matches.') : t('The people you write to show here.')}</Empty>
      ) : (
        <div className="list" ref={list} role="listbox" aria-label={t('People')}>
          {contacts.map((c, i) => {
            const place = [c.title, c.organization].filter(Boolean).join(' · ') || c.domain
            return (
              <div
                key={c.address}
                className="row contact"
                role="option"
                aria-selected={i === index}
                data-selected={i === index || undefined}
                onClick={() => onSelect(i)}
                onDoubleClick={() => onOpen(c)}
                onContextMenu={menu(c, i)}
              >
                <Avatar person={{ name: c.name, address: c.address }} small />
                <span className="who">
                  <strong>{c.name || displayName({ address: c.address })}</strong>
                  <span className="muted">{c.address}</span>
                </span>
                <span className="place muted">{place}</span>
                <span className="date" title={c.count ? t('{fromYou} from you, {fromThem} from them', { fromYou: c.fromYou, fromThem: c.fromThem }) : c.directory ? t('In a company directory') : t('A saved contact')}>
                  {c.count ? `${c.count} · ${shortDate(c.last!)}` : c.directory && !c.saved ? t('Directory') : t('Saved')}
                </span>
                <button className="icon small more" title={t('Actions  .')} aria-label={t('Actions for {name}', { name: c.name || c.address })} onClick={menu(c, i)}>
                  <Ellipsis size={15} />
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
