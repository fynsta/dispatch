import { Ellipsis, Search, Settings2, X } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { displayName, type Correspondent } from './api'
import { t, tn } from './i18n'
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

/** Everyone, or only the contacts saved in an account or address book. */
export type ContactsShown = 'all' | 'saved'

type Props = {
  /** null until /api/people answers. */
  contacts: Correspondent[] | null
  filter: string
  shown: ContactsShown
  index: number
  field: RefObject<HTMLInputElement | null>
  onFilter: (filter: string) => void
  onShow: (shown: ContactsShown) => void
  /** Settings for the address books and the accounts' contacts. */
  onManage: () => void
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
export function Contacts({ contacts, filter, shown, index, field, onFilter, onShow, onManage, onSelect, onOpen, onMenu }: Props) {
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
      <header className="contacts-head">
        <h1>
          {t('People')} {contacts && <span className="muted">{filter ? tn(contacts.length, '{n} found', '{n} found') : tn(contacts.length, '{n} person', '{n} people')}</span>}
        </h1>
        <label className="search contacts-find">
          <Search size={15} />
          <input ref={field} aria-label={t('Find someone')} placeholder={t('Find someone by name, address or organisation')} value={filter} onChange={(e) => onFilter(e.target.value)} onKeyDown={onKey} />
          {filter && (
            <button className="icon small" title={t('Clear the filter')} aria-label={t('Clear the filter')} onClick={() => (onFilter(''), field.current?.focus())}>
              <X size={14} />
            </button>
          )}
        </label>
        <div className="segmented" role="group" aria-label={t('Show')}>
          <button aria-pressed={shown === 'all'} onClick={() => onShow('all')}>
            {t('All')}
          </button>
          <button aria-pressed={shown === 'saved'} title={t('The contacts saved in your accounts and address books')} onClick={() => onShow('saved')}>
            {t('Saved')}
          </button>
        </div>
        <button className="icon" title={t('Manage address books')} aria-label={t('Manage address books')} onClick={onManage}>
          <Settings2 size={16} />
        </button>
      </header>
      {!contacts ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : !contacts.length ? (
        <Empty kind={filter ? 'search' : 'people'}>{filter ? t('Nobody matches.') : shown === 'saved' ? t('No saved contacts yet.') : t('The people you write to show here.')}</Empty>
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
