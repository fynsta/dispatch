import { ArrowUpRight, Bookmark, Check, Combine, Ellipsis, Search, SquarePen, UserPlus, X } from 'lucide-react'
import { Fragment, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { has } from '../../../server/text/fold.ts'
import { nextBirthday } from '../../../server/contacts/details.ts'
import { displayName } from '../api'
import { locale, t, tn } from '../i18n'
import { shown as keyShown, titled, useKey } from '../keys'
import { useListKeys } from '../listKeys'
import { shortDate } from '../mail/MessageList'
import { Action } from '../mail/Toolbar'
import { Avatar } from '../components/Avatar'
import { Empty } from '../components/EmptyArt'
import { FindButton, FindField } from '../components/FindField'
import { SectionHead } from '../components/SectionHead'
import type { ContactGroup, Correspondent } from '../../../server/api/people.js'
import { PEOPLE_LISTS } from './PeopleSidebar'

/** Contacts whose name, addresses or organisation contain every word of `filter`, in their original order. */
export function filterContacts(contacts: Correspondent[], filter: string) {
  const words = filter.split(/\s+/).filter(Boolean)
  if (!words.length) return contacts
  return contacts.filter((c) => {
    const text = [c.name, c.address, ...(c.addresses ?? []), c.organization, c.domain].filter(Boolean).join(' ')
    return words.every((w) => has(text, w))
  })
}

/** Search query for all mail with someone, across any of their addresses. */
export const withAll = ({ address, addresses = [] }: { address: string; addresses?: string[] }) => [address, ...addresses].map((a) => `with:${a}`).join(' OR ')

/** Sorts A to Z by name, falling back to the address. */
export const sortByName = <T extends Correspondent>(contacts: T[]) => contacts.toSorted((a, b) => (a.name || a.address).localeCompare(b.name || b.address, locale(), { sensitivity: 'base' }))

/** Which list People shows: everyone, those awaiting your answer, saved contacts, those with a birthday, or one group's members. */
export type ContactsShown = 'all' | 'unanswered' | 'saved' | 'birthdays' | 'groups'

/** The heading of a list of People: the section's name over everyone, else the list's as the sidebar has it. */
function headingOf(shown: ContactsShown) {
  const list = shown === 'all' ? undefined : PEOPLE_LISTS.find((l) => l.shown === shown)
  return list ? t(list.label) : t('People')
}

/** The heading a row is listed under: by recency of the last mail (today, this week, ...) or by the name's first letter. */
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

/** A row in People: a person, or a member of the group shown (`inGroup` is its ID). */
export type ContactRow = Correspondent & { inGroup?: string }

const nobody = { organization: null, title: null, domain: null, saved: true, count: 0, fromYou: 0, fromThem: 0, last: null }

/** A group's members sorted A to Z, enriched with the matching person from `contacts` where there is one. */
export function memberRows(group: ContactGroup, contacts: Correspondent[], filter: string): ContactRow[] {
  const known = new Map(contacts.flatMap((c) => [c.address, ...(c.addresses ?? [])].map((a) => [a, c])))
  // A member is listed under the address the group holds, even if the person has other addresses.
  const members = group.members.map((m): ContactRow => {
    const c = known.get(m.address)
    return c ? { ...c, address: m.address, addresses: [c.address, ...(c.addresses ?? [])].filter((a) => a !== m.address), inGroup: group.id } : { ...nobody, address: m.address, name: m.name, inGroup: group.id }
  })
  return sortByName(filterContacts(members, filter))
}

type Props = {
  /** null until /api/people (and, for a group, /api/groups) has answered. */
  contacts: ContactRow[] | null
  filter: string
  shown: ContactsShown
  index: number
  field: RefObject<HTMLInputElement | null>
  /** Whether the search field in the window head is open, and the key that opens it. */
  finding: boolean
  findKey?: string
  onFinding: (open: boolean) => void
  onSearchAll?: (text: string) => void
  onFilter: (filter: string) => void
  onSelect: (index: number) => void
  /** ↵ or double-click: open all mail with them. */
  onOpen: (contact: Correspondent) => void
  onWriteGroup: (group: ContactGroup) => void
  /** Right-click or … on a row: opens the contact menu at the pointer. A group member row carries its group as `inGroup`. */
  onMenu: (contact: ContactRow, at: { x: number; y: number }) => void
  /** Most recent correspondence first, or A to Z. */
  order: 'recent' | 'name'
  onOrder: (order: 'recent' | 'name') => void
  /** Addresses marked with X or the row checkbox, which toggles one in or out. */
  marked: Set<string>
  onMark: (address: string) => void
  /** The group shown, whose actions go in the window head, including removing a member. */
  group: ContactGroup | null
  onAddPeople: (group: ContactGroup) => void
  onGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => void
  onTakeOut: (group: ContactGroup, contact: ContactRow) => void
  /** Number of people saved more than once; offers merging in the everyone and saved lists. */
  duplicates?: number
  onDuplicates?: () => void
}

/**
 * The People list: everyone you have mail with (recent first or A to Z), those awaiting your answer, saved contacts or a
 * group, as the sidebar selects; the selected person shows in the person panel beside. The search filters by name,
 * address and organisation and adds matches from the company directories.
 */
export function Contacts({ contacts, filter, shown, index, field, finding, findKey, onFinding, onSearchAll, onFilter, onSelect, onOpen, onWriteGroup, onMenu, order, onOrder, marked, onMark, group, onAddPeople, onGroupMenu, onTakeOut, duplicates = 0, onDuplicates }: Props) {
  const key = useKey()
  const list = useRef<HTMLDivElement>(null)
  const picking = marked.size > 0
  // Headings between rows: recency or first letter, none in a group or while searching; for birthdays, the month of the next one.
  const banded = !filter.trim() && shown !== 'groups'
  const now = new Date()
  const bandFor = (c: Correspondent) => (shown === 'birthdays' ? birthdayBand(c, now) : bandOf(c, order, now))

  const move = useListKeys({ count: contacts?.length ?? 0, index, onIndex: onSelect, list })

  // In the search field, ↑ and ↓ still move through the list and ↵ opens the selected row.
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (move(e)) return true
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && contacts?.[index]) onOpen(contacts[index])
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
        title={group ? group.name : headingOf(shown)}
        subtitle={contacts && (filter ? tn(contacts.length, '{n} found', '{n} found') : tn(contacts.length, '{n} person', '{n} people'))}
      >
        {/* Group actions, separate from the selected member's actions. */}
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
        <div className="empty contacts-empty">
          <span className="spinner" />
        </div>
      ) : !contacts.length ? (
        <Empty kind={filter ? 'search' : 'people'} className="contacts-empty">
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
            // While searching, company directory results get their own heading.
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

/** Menu position for a menu opened from a button: just below it. */
function below(button: Element) {
  const box = button.getBoundingClientRect()
  return { x: box.left, y: box.bottom + 4 }
}

/** Contacts with a birthday, soonest first (today's first). */
export const byNextBirthday = <T extends Correspondent>(contacts: T[], now = new Date()) =>
  contacts.filter((c) => c.birthday).toSorted((a, b) => nextBirthday(a.birthday!, now).days - nextBirthday(b.birthday!, now).days)

/** Birthday-order heading: "Today", else the month of the next birthday, with the year if it isn't this year. */
function birthdayBand(c: Correspondent, now: Date) {
  if (!c.birthday) return ''
  const { date, days } = nextBirthday(c.birthday, now)
  if (days === 0) return t('Today')
  return date.toLocaleDateString(locale(), date.getFullYear() === now.getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' })
}

/** The next birthday as "Today", "Tomorrow" or a date; the first two are accented. */
function birthdayOf(birthday: string, now: Date) {
  const { date, days, turns } = nextBirthday(birthday, now)
  const when = days === 0 ? t('Today') : days === 1 ? t('Tomorrow') : date.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
  return (
    <span className={days <= 1 ? 'date contact-waits' : 'date'} title={turns ? t('Turns {n}', { n: turns }) : undefined}>
      {when}
    </span>
  )
}

/** Date of the last mail with someone, with an arrow when you wrote it, accented when it awaits your answer. */
function lastOf(c: ContactRow) {
  if (!c.last) return <span className="date">{c.directory && !c.saved ? t('Directory') : t('Saved')}</span>
  const counts = t('{fromYou} from you, {fromThem} from them', { fromYou: c.fromYou, fromThem: c.fromThem })
  const lastWriter = c.unanswered ? t('Their last message waits for your answer') : c.lastFrom === 'you' ? t('You wrote last') : t('They wrote last')
  return (
    <span className={c.unanswered ? 'date contact-waits' : 'date'} title={`${lastWriter} · ${counts}`}>
      {c.lastFrom === 'you' && <ArrowUpRight size={12} aria-label={t('You wrote last')} />}
      {shortDate(c.last)}
    </span>
  )
}
