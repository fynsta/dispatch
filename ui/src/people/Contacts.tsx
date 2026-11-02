import { ArrowUpRight, Bookmark, Check, Combine, Ellipsis, Search, SquarePen, UserPlus, X } from 'lucide-react'
import { Fragment, useEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { has } from '../../../server/fold.ts'
import { nextBirthday } from '../../../server/contacts/details.ts'
import { displayName, type ContactGroup, type Correspondent } from '../api'
import { locale, t, tn } from '../i18n'
import { shown as keyShown, titled, useKey } from '../keys'
import { shortDate } from '../mail/MessageList'
import { Action } from '../mail/Toolbar'
import { Avatar } from '../components/Avatar'
import { Empty } from '../components/EmptyArt'
import { FindButton, FindField } from '../components/FindField'
import { SectionHead } from '../components/SectionHead'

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

/**
 * Everyone, those whose last message waits for your answer, the contacts saved in an account or address book, those with
 * a birthday, or one contact group's members.
 */
export type ContactsShown = 'all' | 'unanswered' | 'saved' | 'birthdays' | 'groups'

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

/** A row of People: someone, or a member of the group shown (`inGroup`, its ID). */
export type ContactRow = Correspondent & { inGroup?: string }

const nobody = { organization: null, title: null, domain: null, saved: true, count: 0, fromYou: 0, fromThem: 0, last: null }

/** A group's members as People lists them, A to Z, each as People knows them where it does. */
export function memberRows(group: ContactGroup, contacts: Correspondent[], filter: string): ContactRow[] {
  const known = new Map(contacts.flatMap((c) => [c.address, ...(c.addresses ?? [])].map((a) => [a, c])))
  // A member is in it by the address the group has, whichever of theirs it is.
  const members = group.members.map((m): ContactRow => {
    const c = known.get(m.address)
    return c ? { ...c, address: m.address, addresses: [c.address, ...(c.addresses ?? [])].filter((a) => a !== m.address), inGroup: group.id } : { ...nobody, address: m.address, name: m.name, inGroup: group.id }
  })
  return sortByName(filterContacts(members, filter))
}

type Props = {
  /** null until /api/people answers, and for a group /api/groups too. */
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
  onWriteGroup: (group: ContactGroup) => void
  /** A right-click or the … on a row: what can be done with them, at the pointer. A group's member says which, as `inGroup`. */
  onMenu: (contact: ContactRow, at: { x: number; y: number }) => void
  /** The last you wrote with first, or A to Z. */
  order: 'recent' | 'name'
  onOrder: (order: 'recent' | 'name') => void
  /** Those picked with X and the rest, by address; their box puts one in or takes them out. */
  marked: Set<string>
  onMark: (address: string) => void
  /** The group shown, whose head is the window's: what it does, and taking someone out of it. */
  group: ContactGroup | null
  onAddPeople: (group: ContactGroup) => void
  onGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => void
  onTakeOut: (group: ContactGroup, contact: ContactRow) => void
  /** How many people are saved more than once, offered over everyone and the saved contacts, to merge. */
  duplicates?: number
  onDuplicates?: () => void
}

/**
 * People: everyone you have mail with, the last you wrote with first or A to Z, those waiting for your answer, your saved
 * contacts, or one of your groups, as their sidebar picks; the one picked shows in the person panel beside. Its search filters
 * them by name, address and organisation, and adds whom the company directories have for it.
 */
export function Contacts({ contacts, filter, shown, index, field, finding, findKey, onFinding, onSearchAll, onFilter, onSelect, onOpen, onWriteGroup, onMenu, order, onOrder, marked, onMark, group, onAddPeople, onGroupMenu, onTakeOut, duplicates = 0, onDuplicates }: Props) {
  const key = useKey()
  const list = useRef<HTMLDivElement>(null)
  const picking = marked.size > 0
  // Headings between the rows: when the last mail went, or the first letter; none in a group, or while searching. By
  // birthday, the month of the next.
  const banded = !filter.trim() && shown !== 'groups'
  const now = new Date()
  const bandFor = (c: Correspondent) => (shown === 'birthdays' ? birthdayBand(c, now) : bandOf(c, order, now))

  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  // In the field, ↑ and ↓ still go through the list, and ↵ opens the one picked.
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step && contacts?.length) onSelect(Math.min(Math.max(index + step, 0), contacts.length - 1))
    else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && contacts?.[index]) onOpen(contacts[index])
    else return false
    return true
  }
  const menu = (contact: ContactRow, i: number) => (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    e.stopPropagation()
    onSelect(i)
    onMenu(contact, e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : below(e.currentTarget))
  }

  return (
    <div className="contacts">
      <SectionHead
        title={group ? group.name : shown === 'unanswered' ? t('Unanswered') : shown === 'birthdays' ? t('Birthdays') : t('People')}
        subtitle={contacts && (filter ? tn(contacts.length, '{n} found', '{n} found') : tn(contacts.length, '{n} person', '{n} people'))}
      >
        {/* The group's own, apart from what is done to the person picked in it. */}
        {group && (
          <>
            <button className="ghost" title={titled(t('Write to {group}', { group: group.name }), key('people-new'))} onClick={() => onWriteGroup(group)}>
              <SquarePen size={15} />
              {t('Write to all')}
            </button>
            <Action icon={<UserPlus size={18} />} label={t('Add people to {group}', { group: group.name })} keys={key('people-group')} onClick={() => onAddPeople(group)} />
            <Action icon={<Ellipsis size={18} />} label={t('More for {group}', { group: group.name })} onClick={(e) => onGroupMenu(group, below(e.currentTarget))} />
          </>
        )}
        {banded && shown !== 'birthdays' && (
          <div className="segmented" role="group" aria-label={t('Order')}>
            {(['recent', 'name'] as const).map((o) => (
              <button key={o} aria-pressed={order === o} title={titled(o === 'recent' ? t('The last you wrote with first') : t('A to Z by name'), key('people-order'))} onClick={() => onOrder(o)}>
                {o === 'recent' ? t('Recent') : t('A–Z')}
              </button>
            ))}
          </div>
        )}
      </SectionHead>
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
      {duplicates > 0 && onDuplicates && !filter && (shown === 'all' || shown === 'saved') && (
        <div className="list-banner contacts-duplicates">
          <Combine size={13} />
          <span>{tn(duplicates, '{n} person is saved more than once', '{n} people are saved more than once')}</span>
          <button className="link" onClick={onDuplicates}>
            {t('Review')}
          </button>
        </div>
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
                  : shown === 'birthdays'
                    ? t('No saved contact has a birthday yet. Edit contact adds one.')
                    : t('The people you write to show here.')}
        </Empty>
      ) : (
        <div className={['list', picking && 'selecting'].filter(Boolean).join(' ')} ref={list} role="listbox" aria-label={group ? group.name : t('People')} aria-multiselectable>
          {contacts.map((c, i) => {
            const band = banded ? bandFor(c) : null
            const heading = band && (i === 0 || bandFor(contacts[i - 1]) !== band) ? band : null
            // While searching, whom a company directory has follow under their own heading.
            const directory = c.directory && !contacts[i - 1]?.directory ? t('In a company directory') : null
            return (
              <Fragment key={c.address}>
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
    const place = [c.title, c.organization].filter(Boolean).join(' · ') || c.domain
    const name = c.name || displayName({ address: c.address })
    const checked = marked.has(c.address)
    const others = c.addresses?.length ?? 0
    return (
      <div
        className={['list-row contact', c.unanswered && 'unread'].filter(Boolean).join(' ')}
        role="option"
        aria-selected={i === index}
        aria-checked={picking ? checked : undefined}
        data-selected={i === index || undefined}
        data-checked={checked || undefined}
        onClick={(e) => (e.metaKey || e.ctrlKey || e.shiftKey ? onMark(c.address) : onSelect(i))}
        onDoubleClick={() => onOpen(c)}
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
        {shown === 'birthdays' && c.birthday ? birthdayOf(c.birthday, now) : lastOf(c)}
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

/** Saved contacts with a birthday, the next first; today's first of all. */
export const byNextBirthday = <T extends Correspondent>(contacts: T[], now = new Date()) =>
  contacts.filter((c) => c.birthday).toSorted((a, b) => nextBirthday(a.birthday!, now).days - nextBirthday(b.birthday!, now).days)

/** The heading of someone's row by birthday: the month of their next, with its year where it isn't this one's. */
function birthdayBand(c: Correspondent, now: Date) {
  if (!c.birthday) return ''
  const { date, days } = nextBirthday(c.birthday, now)
  if (days === 0) return t('Today')
  return date.toLocaleDateString(locale(), date.getFullYear() === now.getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' })
}

/** When someone's next birthday is: today, tomorrow, or its day; the accent for those. */
function birthdayOf(birthday: string, now: Date) {
  const { date, days, turns } = nextBirthday(birthday, now)
  const when = days === 0 ? t('Today') : days === 1 ? t('Tomorrow') : date.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
  return (
    <span className={days <= 1 ? 'date contact-waits' : 'date'} title={turns ? t('Turns {n}', { n: turns }) : undefined}>
      {when}
    </span>
  )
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
