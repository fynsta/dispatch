import { Ellipsis, Search, Settings2, Users, X } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { has } from '../../../server/fold.js'
import { displayName, type ContactGroup, type Correspondent } from '../api'
import { t, tn } from '../i18n'
import { shortDate } from '../mail/MessageList'
import { Avatar } from '../mail/Reader'
import { Empty } from '../components/EmptyArt'

/** The contacts whose name, address or organisation has every word of `filter`, in the order they came. */
export function filterContacts(contacts: Correspondent[], filter: string) {
  const words = filter.split(/\s+/).filter(Boolean)
  if (!words.length) return contacts
  return contacts.filter((c) => {
    const text = [c.name, c.address, c.organization, c.domain].filter(Boolean).join(' ')
    return words.every((w) => has(text, w))
  })
}

/** Everyone, only the contacts saved in an account or address book, or the contact groups with their members. */
export type ContactsShown = 'all' | 'saved' | 'groups'

/** A row of People: someone, or in Groups a group's head (`group`, with no address) or one of its members (`inGroup`, its ID). */
export type ContactRow = Correspondent & { group?: ContactGroup; inGroup?: string }

const nobody = { organization: null, title: null, domain: null, saved: true, count: 0, fromYou: 0, fromThem: 0, last: null }

/**
 * Groups as People lists them: each group's head, then its members, as People knows them where it does. Filtered, a
 * group whose name has every word shows whole; another shows only its members who match, and not at all with none.
 */
export function groupRows(groups: ContactGroup[], contacts: Correspondent[], filter: string): ContactRow[] {
  const words = filter.split(/\s+/).filter(Boolean)
  const known = new Map(contacts.map((c) => [c.address, c]))
  const rows: ContactRow[] = []
  for (const group of groups) {
    const members = group.members.map((m): ContactRow => ({ ...(known.get(m.address) ?? { ...nobody, address: m.address, name: m.name }), inGroup: group.id }))
    const whole = words.every((w) => has(group.name, w))
    const shown = whole ? members : filterContacts(members, filter)
    // A group of no one yet shows by its name, to put people in.
    if (shown.length || (whole && !members.length)) rows.push({ ...nobody, address: '', name: group.name, group }, ...shown)
  }
  return rows
}

type Props = {
  /** null until /api/people answers, and in Groups /api/groups too. */
  contacts: ContactRow[] | null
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
  /** ↵ or a double click on a group's head: a message to all of it. */
  onWriteGroup: (group: ContactGroup) => void
  /** A right-click or the … on a row: what can be done with them, at the pointer. */
  /** A row's menu: a member's under a group says which, as `inGroup`. */
  onMenu: (contact: ContactRow, at: { x: number; y: number }) => void
}

/**
 * People, in the sidebar: everyone you have mail with, the last you wrote with first, and your saved contacts; the one picked shows in the person panel
 * beside. Typing filters them by name, address and organisation, and adds whom the company directories have for it.
 */
export function Contacts({ contacts, filter, shown, index, field, onFilter, onShow, onManage, onSelect, onOpen, onWriteGroup, onMenu }: Props) {
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  // In the field, ↑ and ↓ still go through the list, ↵ opens the one picked, and Esc clears the filter, then leaves the field.
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step && contacts?.length) onSelect(Math.min(Math.max(index + step, 0), contacts.length - 1))
    else if (e.key === 'Enter' && contacts?.[index]) open(contacts[index])
    else if (e.key === 'Escape') filter ? onFilter('') : e.currentTarget.blur()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const open = (row: ContactRow) => (row.group ? onWriteGroup(row.group) : onOpen(row))
  const menu = (contact: ContactRow, i: number) => (e: MouseEvent<HTMLElement>) => {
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
          {t('People')}{' '}
          {contacts && (
            <span className="muted">
              {shown === 'groups'
                ? tn(contacts.filter((c) => c.group).length, '{n} group', '{n} groups')
                : filter
                  ? tn(contacts.length, '{n} found', '{n} found')
                  : tn(contacts.length, '{n} person', '{n} people')}
            </span>
          )}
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
          <button aria-pressed={shown === 'groups'} title={t('The groups kept among your contacts')} onClick={() => onShow('groups')}>
            {t('Groups')}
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
        <Empty kind={filter ? 'search' : 'people'}>{filter ? t('Nobody matches.') : shown === 'saved' ? t('No saved contacts yet.') : shown === 'groups' ? t('The groups you keep among your contacts show here.') : t('The people you write to show here.')}</Empty>
      ) : (
        <div className="list" ref={list} role="listbox" aria-label={shown === 'groups' ? t('Groups') : t('People')}>
          {contacts.map((c, i) => {
            if (c.group) {
              const group = c.group
              return (
                <div
                  key={`group ${group.id}`}
                  className="row contact group-head"
                  role="option"
                  aria-selected={i === index}
                  data-selected={i === index || undefined}
                  onClick={() => onSelect(i)}
                  onDoubleClick={() => onWriteGroup(group)}
                >
                  <span className="group-mark">
                    <Users size={15} />
                  </span>
                  <span className="who">
                    <strong>{group.name}</strong>
                    <span className="muted">{tn(group.members.length, '{n} person', '{n} people')}</span>
                  </span>
                  <span className="place muted">{group.where}</span>
                </div>
              )
            }
            const place = [c.title, c.organization].filter(Boolean).join(' · ') || c.domain
            return (
              <div
                key={c.inGroup ? `${c.inGroup} ${c.address}` : c.address}
                className={c.inGroup ? 'row contact in-group' : 'row contact'}
                role="option"
                aria-selected={i === index}
                data-selected={i === index || undefined}
                onClick={() => onSelect(i)}
                onDoubleClick={() => open(c)}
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
