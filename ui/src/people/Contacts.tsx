import { ArrowUpRight, Bookmark, Combine, Ellipsis, SquarePen, Star, UserPlus, X } from 'lucide-react'
import { classes } from '../classes'
import type { MouseEvent } from 'react'
import { nextBirthday } from '../../../server/contacts/details.ts'
import { displayName } from '../../../server/text/addresses.ts'
import { daysBetween } from '../../../server/text/dates.ts'
import { locale, t, tn } from '../i18n'
import { labelOf, titled, useKey } from '../keys'
import { EntryList, ListRow, type Between } from '../list/EntryList'
import { personEntry, personId, type Entry } from '../list/entries'
import type { Selection } from '../list/useEntries'
import { dayText, monthText, shortDate } from '../times'
import { Action } from '../components/Action'
import { below, menuPlace } from '../components/ContextMenu'
import { Avatar } from '../components/Avatar'
import { Empty } from '../components/EmptyArt'
import { SectionHead } from '../components/SectionHead'
import type { ContactGroup, Correspondent } from '../../../server/api/people.ts'
import { isVip, type ContactRow, type ContactsShown } from './contactList'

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
  shown: ContactsShown
  selection: Pick<Selection, 'selected' | 'checked' | 'select' | 'check'>
  onOpen: (contact: Correspondent) => void
  onWriteGroup: (group: ContactGroup) => void
  onMenu: (contact: ContactRow, at: { x: number; y: number }) => void
  order: 'recent' | 'name'
  onOrder: (order: 'recent' | 'name') => void
  group: ContactGroup | null
  onAddPeople: (group: ContactGroup) => void
  onGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => void
  onTakeOut: (group: ContactGroup, contact: ContactRow) => void
  duplicates?: number
  onDuplicates?: () => void
  vips: string[]
}

export function Contacts({ contacts, shown, selection, onOpen, onWriteGroup, onMenu, order, onOrder, group, onAddPeople, onGroupMenu, onTakeOut, duplicates = 0, onDuplicates, vips }: Props) {
  const key = useKey()
  const { selected, checked, select, check } = selection
  const picking = checked.size > 0
  const byId = new Map(contacts?.map((c) => [personId(c.address), c]))
  const banded = shown !== 'groups'
  const now = new Date()
  const bandFor = (c: Correspondent) => (shown === 'birthdays' ? birthdayBand(c, now) : bandOf(c, order, now))

  const menu = (contact: ContactRow) => (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    e.stopPropagation()
    select(personId(contact.address))
    onMenu(contact, menuPlace(e))
  }

  return (
    <div className="contacts">
      <SectionHead
        title={group ? group.name : headingOf(shown)}
        subtitle={contacts && tn(contacts.length, '{n} person', '{n} people')}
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
      {duplicates > 0 && onDuplicates && (shown === 'all' || shown === 'saved') && (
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
        <Empty kind="people" className="contacts-empty">
          {group
            ? t('No one is in {group} yet.', { group: group.name })
            : shown === 'unanswered'
              ? t('Nobody waits for your answer.')
              : shown === 'saved'
                ? t('No saved contacts yet.')
                : shown === 'vips'
                  ? t('No VIPs yet.')
                  : shown === 'birthdays'
                    ? t('No saved contact has a birthday yet. Add one with Edit contact.')
                    : t('The people you write to show here.')}
        </Empty>
      ) : (
        <EntryList
          className={classes('list', picking && 'selecting')}
          items={items(contacts)}
          row={(entry) => row(entry.id, byId.get(entry.id)!)}
          selectedId={selected?.id}
          label={group ? group.name : t('People')}
          multiselectable
          motion={contacts}
        />
      )}
    </div>
  )

  function items(rows: ContactRow[]) {
    return rows.flatMap((c, i): (Entry | Between)[] => {
      const band = banded ? bandFor(c) : null
      const heading = band && (i === 0 || bandFor(rows[i - 1]) !== band) ? band : null
      const directory = c.directory && !rows[i - 1]?.directory ? t('In a company directory') : null
      const between: Between[] = heading || directory ? [{ key: `band ${c.address}`, between: <div className="contacts-band caps-label" role="presentation">{heading ?? directory}</div> }] : []
      return [...between, personEntry(c)]
    })
  }

  function row(id: string, c: ContactRow) {
    const place = [c.title, c.organization].filter(Boolean).join(' · ') || c.domain
    const name = c.name || displayName({ address: c.address })
    const others = c.addresses?.length ?? 0
    return (
      <ListRow
        id={id}
        className={classes('list-row contact', c.unanswered && 'unread')}
        selected={id === selected?.id}
        checked={checked.has(id)}
        selecting={picking}
        onClick={() => select(id)}
        onCheck={(range) => check(id, range)}
        pick={{ key: 'people-select', label: t('Select {name}', { name }) }}
        onDoubleClick={() => onOpen(c)}
        onContextMenu={menu(c)}
      >
        <Avatar person={{ name: c.name, address: c.address }} small />
        <span className="contact-who">
          <strong>{name}</strong>
          {c.saved && !c.directory && <Bookmark className="contact-saved" size={11} aria-label={t('A saved contact')} />}
          {isVip(c, vips) && <Star className="contact-vip" size={11} aria-label={t('A VIP')} />}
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
            label={t('Remove {name} from {group}', { name, group: group.name })}
            tip={t('Remove from {group}', { group: group.name })}
            keys={key('people-remove')}
            onClick={(e) => (e.stopPropagation(), onTakeOut(group, c))}
          />
        ) : (
          <Action className="small more" icon={<Ellipsis size={15} />} label={t('Actions for {name}', { name })} tip={t('Actions')} keys={key('people-menu')} onClick={menu(c)} />
        )}
      </ListRow>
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
