import { ArrowUpRight, Bookmark, Check, Ellipsis, Search, SquarePen, UserPlus, Users, X } from 'lucide-react'
import { Fragment, useEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { has } from '../../../server/fold.js'
import { displayName, type ContactGroup, type Correspondent } from '../api'
import { locale, t, tn } from '../i18n'
import { shown as keyShown, titled, useKey } from '../keys'
import { shortDate } from '../mail/MessageList'
import { Action } from '../mail/Toolbar'
import { Avatar } from '../components/Avatar'
import { Empty } from '../components/EmptyArt'
import { FindButton, FindField } from '../components/FindField'
import { HeadActions, SectionHead } from '../components/SectionHead'

/** The contacts whose name, addresses or organisation has every word of `filter`, in the order they came. */
export function filterContacts(contacts: Correspondent[], filter: string) {
  const words = filter.split(/\s+/).filter(Boolean)
  if (!words.length) return contacts
  return contacts.filter((c) => {
    const text = [c.name, c.address, ...(c.addresses ?? []), c.organization, c.domain].filter(Boolean).join(' ')
    return words.every((w) => has(text, w))
  })
}

/** A search for all mail with someone, at any of their addresses. */
export const withAll = ({ address, addresses = [] }: { address: string; addresses?: string[] }) => [address, ...addresses].map((a) => `with:${a}`).join(' OR ')

/** Contacts A to Z by their name, or their address without one. */
export const sortByName = <T extends Correspondent>(contacts: T[]) => contacts.toSorted((a, b) => (a.name || a.address).localeCompare(b.name || b.address, locale(), { sensitivity: 'base' }))

/** Everyone, those whose last message waits for your answer, the contacts saved in an account or address book, or the contact groups with their members. */
export type ContactsShown = 'all' | 'unanswered' | 'saved' | 'groups'

/**
 * The heading a row comes under, as People lists them: by when the last mail went, for the last you wrote with first;
 * by the first letter of the name, A to Z.
 */
export function bandOf(c: Correspondent, order: 'recent' | 'name', now = new Date()) {
  if (order === 'name') {
    const first = (c.name || c.address).trim().charAt(0).toLocaleUpperCase(locale())
    return /\p{L}/u.test(first) ? first : '#'
  }
  if (!c.last) return t('No mail yet')
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(now) - day(new Date(c.last))) / 86_400_000)
  return days <= 0 ? t('Today') : days < 7 ? t('This week') : days < 31 ? t('This month') : t('Earlier')
}

/** A row of People: someone, or in Groups a group's head (`group`, with no address) or one of its members (`inGroup`, its ID). */
export type ContactRow = Correspondent & { group?: ContactGroup; inGroup?: string }

const nobody = { organization: null, title: null, domain: null, saved: true, count: 0, fromYou: 0, fromThem: 0, last: null }

/**
 * Groups as People lists them: each group's head, then its members, as People knows them where it does. Filtered, a
 * group whose name has every word shows whole; another shows only its members who match, and not at all with none.
 * A group shown `alone` has its members alone, A to Z, the head being the window's.
 */
export function groupRows(groups: ContactGroup[], contacts: Correspondent[], filter: string, alone = false): ContactRow[] {
  const words = filter.split(/\s+/).filter(Boolean)
  const known = new Map(contacts.flatMap((c) => [c.address, ...(c.addresses ?? [])].map((a) => [a, c])))
  const rows: ContactRow[] = []
  for (const group of groups) {
    // A member is in it by the address the group has, whichever of theirs it is.
    const members = group.members.map((m): ContactRow => {
      const c = known.get(m.address)
      return c ? { ...c, address: m.address, addresses: [c.address, ...(c.addresses ?? [])].filter((a) => a !== m.address), inGroup: group.id } : { ...nobody, address: m.address, name: m.name, inGroup: group.id }
    })
    if (alone) return sortByName(filterContacts(members, filter))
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
  /** Whether the search is open, in the window's head, and the key that opens it. */
  finding: boolean
  findKey?: string
  onFinding: (open: boolean) => void
  onSearchAll?: (text: string) => void
  onFilter: (filter: string) => void
  onSelect: (index: number) => void
  /** ↵ or a double click: all mail with them. */
  onOpen: (contact: Correspondent) => void
  /** ↵ or a double click on a group's head: a message to all of it. */
  onWriteGroup: (group: ContactGroup) => void
  /** A right-click or the … on a row: what can be done with them, at the pointer. A member's under a group says which, as `inGroup`. */
  onMenu: (contact: ContactRow, at: { x: number; y: number }) => void
  /** The last you wrote with first, or A to Z. */
  order: 'recent' | 'name'
  onOrder: (order: 'recent' | 'name') => void
  /** Those picked with X and the rest, by address; their box puts one in or takes them out. */
  marked: Set<string>
  onMark: (address: string) => void
  /** A group shown alone, whose head is the window's: what it does, and taking someone out of it. */
  group: ContactGroup | null
  onAddPeople: (group: ContactGroup) => void
  onGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => void
  onTakeOut: (group: ContactGroup, contact: ContactRow) => void
}

/**
 * People: everyone you have mail with, the last you wrote with first or A to Z, those waiting for your answer, your saved
 * contacts, or your groups, as their sidebar picks; the one picked shows in the person panel beside. Its search filters
 * them by name, address and organisation, and adds whom the company directories have for it.
 */
export function Contacts({ contacts, filter, shown, index, field, finding, findKey, onFinding, onSearchAll, onFilter, onSelect, onOpen, onWriteGroup, onMenu, order, onOrder, marked, onMark, group, onAddPeople, onGroupMenu, onTakeOut }: Props) {
  const key = useKey()
  const list = useRef<HTMLDivElement>(null)
  const picking = marked.size > 0
  // Headings between the rows: when the last mail went, or the first letter; none in Groups, or while searching.
  const banded = !filter.trim() && (shown === 'all' || shown === 'saved' || shown === 'unanswered')
  const now = new Date()

  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  // In the field, ↑ and ↓ still go through the list, and ↵ opens the one picked.
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step && contacts?.length) onSelect(Math.min(Math.max(index + step, 0), contacts.length - 1))
    else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && contacts?.[index]) open(contacts[index])
    else return false
    return true
  }
  const open = (row: ContactRow) => (row.group ? onWriteGroup(row.group) : onOpen(row))
  const menu = (contact: ContactRow, i: number) => (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    e.stopPropagation()
    onSelect(i)
    onMenu(contact, e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : below(e.currentTarget))
  }

  return (
    <div className="contacts">
      <SectionHead
        title={group ? group.name : shown === 'unanswered' ? t('Unanswered') : t('People')}
        subtitle={
          contacts &&
          (shown === 'groups' && !group
            ? tn(contacts.filter((c) => c.group).length, '{n} group', '{n} groups')
            : filter
              ? tn(contacts.length, '{n} found', '{n} found')
              : tn(contacts.length, '{n} person', '{n} people'))
        }
      >
        {banded && (
          <div className="segmented" role="group" aria-label={t('Order')}>
            {(['recent', 'name'] as const).map((o) => (
              <button key={o} aria-pressed={order === o} title={titled(o === 'recent' ? t('The last you wrote with first') : t('A to Z by name'), key('people-order'))} onClick={() => onOrder(o)}>
                {o === 'recent' ? t('Recent') : t('A–Z')}
              </button>
            ))}
          </div>
        )}
      </SectionHead>
      {group && !picking && (
        <HeadActions label={group.name}>
          <Action icon={<SquarePen size={18} />} label={t('Write to {group}', { group: group.name })} keys={key('people-new')} onClick={() => onWriteGroup(group)} />
          <Action icon={<UserPlus size={18} />} label={t('Add people to {group}', { group: group.name })} keys={key('people-group')} onClick={() => onAddPeople(group)} />
          <Action icon={<Ellipsis size={18} />} label={t('More for {group}', { group: group.name })} onClick={(e) => onGroupMenu(group, below(e.currentTarget))} />
        </HeadActions>
      )}
      {finding ? (
        <FindField
          text={filter}
          onText={onFilter}
          label={t('Search people')}
          placeholder={t('Search people by name, address or organisation')}
          field={field}
          onKeyDown={onKey}
          onClose={() => onFinding(false)}
          onSearchAll={onSearchAll}
        />
      ) : (
        <FindButton keys={findKey} onOpen={() => onFinding(true)} />
      )}
      {!contacts ? (
        <div className="empty">
          <span className="spinner" />
        </div>
      ) : !contacts.length ? (
        <Empty kind={filter ? 'search' : 'people'}>
          {filter
            ? t('Nobody matches.')
            : group
              ? t('No one is in {group} yet.', { group: group.name })
              : shown === 'unanswered'
                ? t('Nobody waits for your answer.')
                : shown === 'saved'
                  ? t('No saved contacts yet.')
                  : shown === 'groups'
                    ? t('The groups you keep among your contacts show here.')
                    : t('The people you write to show here.')}
        </Empty>
      ) : (
        <div className={['list', picking && 'selecting'].filter(Boolean).join(' ')} ref={list} role="listbox" aria-label={shown === 'groups' ? t('Groups') : t('People')} aria-multiselectable>
          {contacts.map((c, i) => {
            const band = banded ? bandOf(c, order, now) : null
            const heading = band && (i === 0 || bandOf(contacts[i - 1], order, now) !== band) ? band : null
            // While searching, whom a company directory has follow under their own heading.
            const directory = c.directory && !contacts[i - 1]?.directory ? t('In a company directory') : null
            return (
              <Fragment key={c.group ? `group ${c.group.id}` : c.inGroup ? `${c.inGroup} ${c.address}` : c.address}>
                {(heading || directory) && (
                  <div className="contacts-band" role="presentation">
                    {heading ?? directory}
                  </div>
                )}
                {row(c, i)}
              </Fragment>
            )
          })}
          {filter.trim() && onSearchAll && (
            <button className="contacts-search-all" onClick={() => onSearchAll(filter.trim())}>
              <Search size={15} />
              <span>{t('Search all mail for “{text}”', { text: filter.trim() })}</span>
              <kbd>{keyShown('⌘↵')}</kbd>
            </button>
          )}
        </div>
      )}
    </div>
  )

  function row(c: ContactRow, i: number) {
    if (c.group) {
      const g = c.group
      return (
        <div
          className="list-row contact group-head"
          role="option"
          aria-selected={i === index}
          data-selected={i === index || undefined}
          onClick={() => onSelect(i)}
          onDoubleClick={() => onWriteGroup(g)}
          onContextMenu={(e) => (e.preventDefault(), onSelect(i), onGroupMenu(g, { x: e.clientX, y: e.clientY }))}
        >
          <span className="group-mark">
            <Users size={15} />
          </span>
          <span className="contact-who">
            <strong>{g.name}</strong>
            <span className="muted">{tn(g.members.length, '{n} person', '{n} people')}</span>
          </span>
          <span className="place muted">{g.where}</span>
        </div>
      )
    }
    const place = [c.title, c.organization].filter(Boolean).join(' · ') || c.domain
    const name = c.name || displayName({ address: c.address })
    const checked = marked.has(c.address)
    const others = c.addresses?.length ?? 0
    return (
      <div
        className={['list-row contact', c.inGroup && !group && 'in-group', c.unanswered && 'unread'].filter(Boolean).join(' ')}
        role="option"
        aria-selected={i === index}
        aria-checked={picking ? checked : undefined}
        data-selected={i === index || undefined}
        data-checked={checked || undefined}
        onClick={(e) => (e.metaKey || e.ctrlKey || e.shiftKey ? onMark(c.address) : onSelect(i))}
        onDoubleClick={() => open(c)}
        onContextMenu={menu(c, i)}
      >
        <button className="pick" title={titled(t('Select'), key('people-select'))} aria-label={t('Select {name}', { name })} onClick={(e) => (e.stopPropagation(), onMark(c.address))}>
          <span className="dot" />
          <span className="box">{checked && <Check size={11} strokeWidth={3} />}</span>
        </button>
        <Avatar person={{ name: c.name, address: c.address }} small />
        <span className="contact-who">
          <strong>{name}</strong>
          {c.saved && !c.directory && <Bookmark className="contact-saved" size={11} aria-label={t('A saved contact')} />}
          <span className="muted">{c.address}</span>
          {others > 0 && (
            <span className="contact-more-addresses" title={c.addresses!.join(', ')}>
              +{others}
            </span>
          )}
        </span>
        <span className="place muted">{place}</span>
        {lastOf(c)}
        {group ? (
          <button className="icon small more" title={titled(t('Take out of {group}', { group: group.name }), key('people-remove'))} aria-label={t('Take {name} out of {group}', { name, group: group.name })} onClick={(e) => (e.stopPropagation(), onTakeOut(group, c))}>
            <X size={15} />
          </button>
        ) : (
          <button className="icon small more" title={titled(t('Actions'), key('people-menu'))} aria-label={t('Actions for {name}', { name })} onClick={menu(c, i)}>
            <Ellipsis size={15} />
          </button>
        )}
      </div>
    )
  }
}

/** Where a menu opened from a button goes: just under it. */
function below(button: Element) {
  const box = button.getBoundingClientRect()
  return { x: box.left, y: box.bottom + 4 }
}

/** When the last mail with someone went, and who wrote it: an arrow where you did, the accent where it waits for your answer. */
function lastOf(c: ContactRow) {
  if (!c.last) return <span className="date">{c.directory && !c.saved ? t('Directory') : t('Saved')}</span>
  const counts = t('{fromYou} from you, {fromThem} from them', { fromYou: c.fromYou, fromThem: c.fromThem })
  const said = c.unanswered ? t('Their last message waits for your answer') : c.lastFrom === 'you' ? t('You wrote last') : t('They wrote last')
  return (
    <span className={c.unanswered ? 'date contact-waits' : 'date'} title={`${said} · ${counts}`}>
      {c.lastFrom === 'you' && <ArrowUpRight size={12} aria-label={t('You wrote last')} />}
      {shortDate(c.last)}
    </span>
  )
}
