import { ArrowUpRight, Bookmark, Check, Combine, Ellipsis, Search, SquarePen, UserPlus, X } from 'lucide-react'
import { Fragment, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { nextBirthday } from '../../../server/contacts/details.ts'
import { displayName } from '../../../server/text/addresses.ts'
import { daysBetween } from '../../../server/text/dates.ts'
import { locale, t, tn } from '../i18n'
import { commandHeld, labelOf, titled, useKey } from '../keys'
import { Kbd } from '../components/Kbd'
import { useListKeys } from '../listKeys'
import { dayText, monthText, shortDate } from '../times'
import { Action } from '../components/Action'
import { below, menuPlace } from '../components/ContextMenu'
import { Avatar } from '../components/Avatar'
import { Empty } from '../components/EmptyArt'
import { FindButton, FindField } from '../components/FindField'
import { SectionHead } from '../components/SectionHead'
import type { ContactGroup, Correspondent } from '../../../server/api/people.js'
import type { ContactRow, ContactsShown } from './contactList'

function headingOf(shown: ContactsShown) {
  return shown === 'all' || shown === 'groups' ? t('People') : labelOf(`people-${shown}`)
}

function bandOf(c: Correspondent, order: 'recent' | 'name', now = new Date()) {
  if (order === 'name') {
    const first = (c.name || c.address).trim().charAt(0).toLocaleUpperCase(locale())
    return /\p{L}/u.test(first) ? first : '#'
  }
  if (!c.last) return t('No mail yet')
  const days = daysBetween(new Date(c.last), now)
  return days <= 0 ? t('Today') : days < 7 ? t('This week') : days < 31 ? t('This month') : t('Earlier')
}


type Props = {
  contacts: ContactRow[] | null
  filter: string
  shown: ContactsShown
  index: number
  field: RefObject<HTMLInputElement | null>
  finding: boolean
  findKey?: string
  onFinding: (open: boolean) => void
  onSearchAll?: (text: string) => void
  onFilter: (filter: string) => void
  onSelect: (index: number) => void
  onOpen: (contact: Correspondent) => void
  onWriteGroup: (group: ContactGroup) => void
  onMenu: (contact: ContactRow, at: { x: number; y: number }) => void
  order: 'recent' | 'name'
  onOrder: (order: 'recent' | 'name') => void
  marked: Set<string>
  onMark: (address: string) => void
  group: ContactGroup | null
  onAddPeople: (group: ContactGroup) => void
  onGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => void
  onTakeOut: (group: ContactGroup, contact: ContactRow) => void
  duplicates?: number
  onDuplicates?: () => void
}

export function Contacts({ contacts, filter, shown, index, field, finding, findKey, onFinding, onSearchAll, onFilter, onSelect, onOpen, onWriteGroup, onMenu, order, onOrder, marked, onMark, group, onAddPeople, onGroupMenu, onTakeOut, duplicates = 0, onDuplicates }: Props) {
  const key = useKey()
  const list = useRef<HTMLDivElement>(null)
  const picking = marked.size > 0
  const banded = !filter.trim() && shown !== 'groups'
  const now = new Date()
  const bandFor = (c: Correspondent) => (shown === 'birthdays' ? birthdayBand(c, now) : bandOf(c, order, now))

  const move = useListKeys({ count: contacts?.length ?? 0, index, onIndex: onSelect, list })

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
    onMenu(contact, menuPlace(e))
  }

  return (
    <div className="contacts">
      <SectionHead
        title={group ? group.name : headingOf(shown)}
        subtitle={contacts && (filter ? tn(contacts.length, '{n} found', '{n} found') : tn(contacts.length, '{n} person', '{n} people'))}
      >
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
        <FindButton label={t('Search people')} keys={findKey} onOpen={() => onFinding(true)} />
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
              <Kbd keys="⌘↵" />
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
        onClick={(e) => (commandHeld(e) || e.shiftKey ? onMark(c.address) : onSelect(i))}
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
          <Action
            className="small more"
            icon={<X size={15} />}
            label={t('Take {name} out of {group}', { name, group: group.name })}
            tip={t('Take out of {group}', { group: group.name })}
            keys={key('people-remove')}
            onClick={(e) => (e.stopPropagation(), onTakeOut(group, c))}
          />
        ) : (
          <Action className="small more" icon={<Ellipsis size={15} />} label={t('Actions for {name}', { name })} tip={t('Actions')} keys={key('people-menu')} onClick={menu(c, i)} />
        )}
      </div>
    )
  }
}

function birthdayBand(c: Correspondent, now: Date) {
  if (!c.birthday) return ''
  const { date, days } = nextBirthday(c.birthday, now)
  if (days === 0) return t('Today')
  return monthText(date, now)
}

function birthdayOf(birthday: string, now: Date) {
  const { date, days, turns } = nextBirthday(birthday, now)
  return (
    <span className={days <= 1 ? 'date contact-waits' : 'date'} title={turns ? t('Turns {n}', { n: turns }) : undefined}>
      {dayText(date, now)}
    </span>
  )
}

function lastOf(c: ContactRow) {
  if (!c.last) return <span className="date">{c.directory && !c.saved ? t('Directory') : t('Saved')}</span>
  const counts = t('{fromYou} from you, {fromThem} from them', { fromYou: c.fromYou, fromThem: c.fromThem })
  const lastWriter = c.unanswered ? t('Waiting for your answer') : c.lastFrom === 'you' ? t('You wrote last') : t('They wrote last')
  return (
    <span className={c.unanswered ? 'date contact-waits' : 'date'} title={`${lastWriter} · ${counts}`}>
      {c.lastFrom === 'you' && <ArrowUpRight size={12} aria-label={t('You wrote last')} />}
      {shortDate(c.last)}
    </span>
  )
}
