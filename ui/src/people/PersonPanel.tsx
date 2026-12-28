import { classes } from '../classes'
import { AtSign, Check, Clock, Copy, Ellipsis, Eye, Mails, MessagesSquare, Reply, SquarePen, UserPen, Users, X } from 'lucide-react'
import { FileKind, FileName } from '../components/FileCard'
import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { useNow } from '../useNow'
import { withAll } from './contactList'
import { ContactFacts } from './ContactFacts'
import { AllowAccess } from '../settings/Access'
import { displayName, firstNameOf } from '../../../server/text/addresses.ts'
import { theirTime } from '../dates'
import { placed, useZones, whereTip } from '../calendar/zones'
import { ZonePicker } from '../calendar/ZonePicker'
import { groupKind } from './groups'
import { fullDate, monthText, shortDate } from '../times'
import { Avatar } from '../components/Avatar'
import { hueFor } from '../../../server/colors.ts'
import { labelled } from '../../../server/contacts/address-labels.ts'
import { AccountMark } from '../components/AccountMark'
import { accountName } from '../../../server/accounts/names.ts'
import { locale, t, tn, tx } from '../i18n'
import { subjectOf } from '../mail/threads'
import { titled, useKey } from '../keys'
import { size } from '../../../server/text/sizes.ts'
import { Action } from '../components/Action'
import { menuPlace, type MenuPlace } from '../components/ContextMenu'
import { HeadActions } from '../components/SectionHead'
import type { Account } from '../../../server/api/accounts.ts'
import type { Person } from '../../../server/api/person.ts'
import type { Summary } from '../../../server/api/mail.ts'
import type { PersonFile, PersonInfo, Whereabouts } from '../../../server/api/people.ts'

type ConversationRow = { kind: 'conversation'; summary: Summary; open?: boolean }
type FileRow = { kind: 'file'; file: PersonFile }
export type PersonRow = ConversationRow | FileRow
type Group = NonNullable<PersonInfo['group']>

const CONVERSATIONS_SHOWN = 5
const PEOPLE_SHOWN = 6

export function rowsOf(info: PersonInfo | null, open: { threadId: string | null; ids: string[] }): PersonRow[] {
  if (!info || info.bulk) return []
  const isOpenConversation = (c: PersonInfo['conversations'][number]) => (c.threadId && c.threadId === open.threadId) || c.ids.some((id) => open.ids.includes(id))
  const isInOpenThread = (m: Summary) => (m.threadId && m.threadId === open.threadId) || open.ids.includes(m.messageId ?? '')
  const firstOpen = info.conversations.find(isOpenConversation)
  return [
    ...info.conversations
      .filter((c) => c === firstOpen || !isOpenConversation(c))
      .slice(0, CONVERSATIONS_SHOWN)
      .map((c): PersonRow => ({ kind: 'conversation', summary: c.latest, open: c === firstOpen })),
    ...info.files.filter((f) => !isInOpenThread(f.message)).map((file): PersonRow => ({ kind: 'file', file })),
  ]
}

export function PersonAside({ label, over, always, children }: { label: string; over: boolean; always?: boolean; children: ReactNode }) {
  return (
    <aside className={classes('person', over && 'over', always && 'always')} aria-label={label}>
      {children}
    </aside>
  )
}

type Props = {
  person: Person
  people: Person[]
  info: PersonInfo | null
  rows: PersonRow[]
  accounts: Account[]
  isOwn: (p: Person) => boolean
  selected: number | null
  over: boolean
  always?: boolean
  onPerson: (p: Person) => void
  onWrite: () => void
  onSearch: (query: string) => void
  onOpen: (row: PersonRow) => void
  onCopy: (address: string) => void
  onAllowed?: () => void
  quickLook?: { shows: (file: PersonFile) => boolean; open: (file: PersonFile) => void }
  onMenu?: (at: MenuPlace) => void
  onClose?: () => void
  onWriteTo?: (address: string) => void
  onDone?: (message: Summary) => void
  onEdit?: () => void
  children?: ReactNode
  after?: ReactNode
}

export function PersonPanel({ person, people, info, rows, accounts, isOwn, selected, over, always, onPerson, onWrite, onSearch, onOpen, onCopy, quickLook, onMenu, onClose, onAllowed, onWriteTo, onDone, onEdit, children, after }: Props) {
  const key = useKey()
  const address = person.address?.toLowerCase() ?? ''
  const name = info?.name || displayName(person)
  const firstName = firstNameOf({ name, address })
  const heading = labelled(name, info?.labels[address])
  const group = info?.group ?? null
  const work = [info?.title, info?.organization ?? info?.department].filter(Boolean).join(' · ')
  const place = group ? '' : work || info?.domain
  const { picked } = useZones()
  const where = info && !info.bulk && !group ? placed(picked, info.address, info.whereabouts) : null
  const conversations = rows.filter((r): r is ConversationRow => r.kind === 'conversation')
  const files = rows.filter((r): r is FileRow => r.kind === 'file')
  const allMail = withAll({ address, addresses: info?.addresses })
  const isSelected = (row: PersonRow) => selected !== null && rows[selected] === row
  const menu = onMenu
    ? (e: MouseEvent<HTMLElement>) => {
        e.preventDefault()
        onMenu(menuPlace(e))
      }
    : undefined
  const top: TopProps = {
    name,
    firstName,
    writes: !info?.bulk,
    onWrite,
    onSearchAll: () => onSearch(allMail),
    onMenu: menu,
    strip: people.length > 1 && <PeopleStrip people={people} address={address} onPerson={onPerson} />,
    head: <PersonHead name={name} heading={heading} firstName={firstName} address={address} onMenu={menu} onCopy={onCopy} />,
  }

  return (
    <PersonAside label={name} over={over} always={always}>
      {always ? <PersonTopInPage {...top} onEdit={info?.savedIn ? onEdit : undefined} /> : <PersonTopInPanel {...top} onClose={onClose} />}

      <dl className="person-facts">
        {group && <GroupFact group={group} accounts={accounts} onAllowed={onAllowed} />}
        {place && <PlaceFact place={place} initial={(info?.organization || info?.domain || place)[0]} hue={hueFor(info?.domain ?? place)} />}
        {info && where && <TheirTime info={info} where={where} />}
        {info && info.addresses.length > 0 && <AddressesFact info={info} onWriteTo={onWriteTo} />}
        {info?.details && <ContactFacts details={info.details} onCopy={onCopy} />}
        {info && info.count > 0 && <MailFact info={info} />}
        {info?.unanswered && <WaitingFact unanswered={info.unanswered} onOpen={onOpen} onDone={onDone} />}
      </dl>

      {children}

      {group?.members && group.members.length > 0 && <MembersSection group={group} members={group.members} onSearch={onSearch} />}

      {conversations.length > 0 && (
        <section>
          <h3 className="caps-label">
            {t('Conversations')}
            <button className="link" title={titled(t('All mail with {name}', { name: firstName }), always ? undefined : key('search'))} onClick={() => onSearch(allMail)}>
              {t('All mail')}
            </button>
          </h3>
          {conversations.map((row) => (
            <ConversationEntry key={row.summary.id} row={row} accounts={accounts} isOwn={isOwn} selected={isSelected(row)} onOpen={onOpen} />
          ))}
        </section>
      )}

      {files.length > 0 && (
        <section>
          <h3 className="caps-label">
            {t('Files')}
            <button className="link" onClick={() => onSearch(`${allMail} has:attachment`)}>
              {t('All files')}
            </button>
          </h3>
          {files.map((row, i) => (
            <FileEntry key={`${row.file.message.id} ${i}`} row={row} quickLook={quickLook} selected={isSelected(row)} onOpen={onOpen} />
          ))}
        </section>
      )}

      {after}
    </PersonAside>
  )
}

function PersonHead({ name, heading, firstName, address, onMenu, onCopy }: { name: string; heading: string; firstName: string; address: string; onMenu?: (e: MouseEvent<HTMLElement>) => void; onCopy: (address: string) => void }) {
  const key = useKey()
  const face = (
    <>
      <Avatar person={{ name, address }} large />
      <h2>{heading}</h2>
    </>
  )
  return (
    <header className="person-head">
      {onMenu ? (
        <button className="profile" title={titled(t('What to do with {name}', { name: firstName }), key('person-menu'))} aria-haspopup="menu" onClick={onMenu} onContextMenu={onMenu}>
          {face}
        </button>
      ) : (
        face
      )}
      <button className="address" title={t('Copy address')} onClick={() => onCopy(address)}>
        <span>{address}</span>
        <Copy size={13} />
      </button>
    </header>
  )
}

function ConversationEntry({ row, accounts, isOwn, selected, onOpen }: { row: ConversationRow; accounts: Account[]; isOwn: (p: Person) => boolean; selected: boolean; onOpen: (row: PersonRow) => void }) {
  const m = row.summary
  const account = accounts.length > 1 ? accounts.find((a) => a.id === m.accountId) : undefined
  return (
    <button className={classes('entry', !m.seen && 'unread')} aria-current={row.open || undefined} data-selected={selected || undefined} onClick={() => onOpen(row)}>
      <span className="title">
        {!m.seen && <span className="dot" />}
        {account && <AccountMark account={account} title={accountName(account)} />}
        <span>{subjectOf(m.subject)}</span>
      </span>
      {row.open ? <span className="person-current">{t('Current')}</span> : <span className="when" title={fullDate(m.date)}>{shortDate(m.date)}</span>}
      <span className="gist">
        {isOwn(m.from) && t('You: ')}
        {m.snippet}
      </span>
    </button>
  )
}

function FileEntry({ row, quickLook, selected, onOpen }: { row: FileRow; quickLook: Props['quickLook']; selected: boolean; onOpen: (row: PersonRow) => void }) {
  const { file } = row
  return (
    <div className="entry attached" role="button" tabIndex={0} data-selected={selected || undefined} onClick={() => onOpen(row)}>
      <FileKind filename={file.name} contentType={file.type} />
      <span className="title">
        <FileName filename={file.name} className="person-file-name" />
      </span>
      {quickLook?.shows(file) && (
        <Action className="small" icon={<Eye size={13} />} label={t('Preview {name}', { name: file.name })} tip={t('Preview')} keys="Space" onClick={(e) => (e.stopPropagation(), quickLook.open(file))} />
      )}
      <span className="gist">{[size(file.size, { t, locale }),file.fromYou && t('from you'), shortDate(file.date)].filter(Boolean).join(' · ')}</span>
    </div>
  )
}

function MembersSection({ group, members, onSearch }: { group: Group; members: NonNullable<Group['members']>; onSearch: (query: string) => void }) {
  const unlisted = group.size != null ? group.size - members.length : 0
  return (
    <section>
      <h3 className="caps-label">{t('In it')}</h3>
      {members.map((m) => (
        <button key={m.address} className="entry member" title={t('All mail with {name}', { name: m.name || m.address })} onClick={() => onSearch(`with:${m.address}`)}>
          <Avatar person={m} small />
          <span className="title">
            <span>{m.name || m.address}</span>
          </span>
          {m.name && <span className="gist">{m.address}</span>}
        </button>
      ))}
      {unlisted > 0 && <p className="muted small">{t('and {n} more', { n: unlisted })}</p>}
    </section>
  )
}

function PlaceFact({ place, initial, hue }: { place: string; initial: string; hue: number }) {
  return (
    <div>
      <dt aria-label={t('Works at')}>
        <span className="person-place-badge" style={{ '--hue': hue } as CSSProperties} aria-hidden>
          {initial.toUpperCase()}
        </span>
      </dt>
      <dd className="org">{place}</dd>
    </div>
  )
}

function AddressesFact({ info, onWriteTo }: { info: PersonInfo; onWriteTo?: (address: string) => void }) {
  return (
    <div>
      <dt aria-label={t('Their addresses')}>
        <AtSign size={15} />
      </dt>
      <dd className="person-lines">
        {info.used.map((u) => (
          <button key={u.address} title={t('Write to {address}', { address: u.address })} disabled={!onWriteTo} onClick={() => onWriteTo?.(u.address)}>
            <span>
              {u.address}
              {info.labels[u.address] && <span className="person-line-label"> · {info.labels[u.address]}</span>}
            </span>
            {u.last && <span className="muted small">{t('used {when}', { when: dateInSentence(u.last) })}</span>}
          </button>
        ))}
      </dd>
    </div>
  )
}

type TopProps = {
  name: string
  firstName: string
  writes: boolean
  strip: ReactNode
  head: ReactNode
  onWrite: () => void
  onSearchAll: () => void
  onMenu?: (e: MouseEvent<HTMLElement>) => void
}

function PersonTopInPanel({ firstName, writes, strip, head, onWrite, onMenu, onClose }: TopProps & { onClose?: () => void }) {
  const key = useKey()
  return (
    <>
      <div className="person-tools">
        {strip}
        {onMenu && <Action icon={<Ellipsis size={16} />} label={t('More for {name}', { name: firstName })} tip={t('More')} keys={key('person-menu')} aria-haspopup="menu" onClick={onMenu} />}
        {onClose && <Action icon={<X size={16} />} label={t('Hide person panel')} keys={key('person-panel')} onClick={onClose} />}
      </div>
      {head}
      {writes && (
        <div className="person-actions">
          <button className="write" title={titled(t('Write to {name}', { name: firstName }), key('compose'))} onClick={onWrite}>
            <SquarePen size={15} /> {t('Write')}
          </button>
        </div>
      )}
    </>
  )
}

function PersonTopInPage({ name, firstName, writes, strip, head, onWrite, onSearchAll, onMenu, onEdit }: TopProps & { onEdit?: () => void }) {
  const key = useKey()
  return (
    <>
      <div className="person-tools">{strip}</div>
      <HeadActions label={name}>
        {writes && <Action icon={<SquarePen size={18} />} label={t('Write to {name}', { name: firstName })} onClick={onWrite} />}
        <Action icon={<Mails size={18} />} label={t('All mail with {name}', { name: firstName })} keys={key('people-open')} onClick={onSearchAll} />
        {onEdit && <Action icon={<UserPen size={18} />} label={t('Edit contact')} keys={key('people-edit')} onClick={onEdit} />}
        {onMenu && <Action icon={<Ellipsis size={18} />} label={t('More for {name}', { name: firstName })} keys={key('people-menu')} onClick={onMenu} />}
      </HeadActions>
      {head}
    </>
  )
}

function PeopleStrip({ people, address, onPerson }: { people: Person[]; address: string; onPerson: (p: Person) => void }) {
  const key = useKey()
  return (
    <div className="people" aria-label={t('People in this conversation')}>
      {people.slice(0, PEOPLE_SHOWN).map((p) => (
        <button
          key={p.address}
          className={p.address?.toLowerCase() === address ? 'on' : undefined}
          title={titled(displayName(p), [key('person-previous'), key('person-next')].filter(Boolean).join(' ') || undefined)}
          aria-label={displayName(p)}
          aria-pressed={p.address?.toLowerCase() === address}
          onClick={() => onPerson(p)}
        >
          <Avatar person={p} small />
        </button>
      ))}
      {people.length > PEOPLE_SHOWN && <span className="more">+{people.length - PEOPLE_SHOWN}</span>}
    </div>
  )
}

function GroupFact({ group, accounts, onAllowed }: { group: Group; accounts: Account[]; onAllowed?: () => void }) {
  const allowIn = group.allow ? accounts.find((a) => a.id === group.allow) : undefined
  return (
    <div>
      <dt aria-label={t('Group')}>
        <Users size={15} />
      </dt>
      <dd>
        <div>{[groupKind(group.kind), group.size != null && tn(group.size, '{n} person', '{n} people')].filter(Boolean).join(' · ')}</div>
        <div className="muted small">{membershipText(group)}</div>
        {allowIn && <AllowAccess account={allowIn} permission="group-members" onAllowed={() => onAllowed?.()} />}
      </dd>
    </div>
  )
}

function membershipText(group: Group) {
  if (group.you === true) return t('You’re in it')
  if (group.you === false) return t('You aren’t in it')
  if (group.kind === 'directory') return t('The directory doesn’t say who is in it')
  if (group.kind === 'learnt') return t('Mail from several people came to you through it')
  return t('Only your organization’s admin can let Dispatch see who is in it')
}

function MailFact({ info }: { info: PersonInfo }) {
  return (
    <div>
      <dt aria-label={t('Mail')}>
        <MessagesSquare size={15} />
      </dt>
      <dd>
        <div className="numbers">{mailCountText(info.count, info.since!, info.syncing)}</div>
        {!info.bulk && (
          <div className="person-exchange">
            <LastFrom who={t('From them')} when={info.fromThem.last} />
            <LastFrom who={t('From you')} when={info.fromYou.last} />
          </div>
        )}
      </dd>
    </div>
  )
}

function WaitingFact({ unanswered, onOpen, onDone }: { unanswered: Summary; onOpen: (row: PersonRow) => void; onDone?: (message: Summary) => void }) {
  return (
    <div className="person-waits">
      <dt aria-label={t('Waiting for your answer')}>
        <Reply size={15} />
      </dt>
      <dd>
        <button className="person-waits-open" onClick={() => onOpen({ kind: 'conversation', summary: unanswered })}>
          <span>{t('Waiting for your answer')}</span>
          <span className="person-waits-subject">{subjectOf(unanswered.subject)}</span>
        </button>
        {onDone && (
          <button className="person-done" title={t('It needs no answer: mark it done')} onClick={() => onDone(unanswered)}>
            <Check size={13} /> {t('Done')}
          </button>
        )}
      </dd>
    </div>
  )
}

function LastFrom({ who, when }: { who: string; when: string | null }) {
  return (
    <>
      <span className="muted">{who}</span>
      <span title={when ? fullDate(when) : undefined}>{when ? shortDate(when) : t('Never')}</span>
    </>
  )
}

function TheirTime({ info, where }: { info: PersonInfo; where: Whereabouts }) {
  const { pick } = useZones()
  const now = useNow()
  const time = theirTime(where.zone, now)
  if (!time) return null
  const name = info.name || info.address
  return (
    <div>
      <dt aria-label={t('Their time')}>
        <Clock size={15} />
      </dt>
      <dd className="their-time">
        <ZonePicker
          className="their-time-pick"
          label={t('Time zone of {name}', { name })}
          value={where.zone}
          title={whereTip(where, now)}
          onChange={(zone) => pick(info.address, zone, info.whereabouts?.zone)}
        >
          {t('{time} for them', { time })}
        </ZonePicker>
      </dd>
    </div>
  )
}

function mailCountText(count: number, since: string, syncing: boolean) {
  const start = new Date(since)
  const now = new Date()
  const parts = { n: <strong key="n">{count}</strong>, since: monthText(start, now) }
  if (start.getFullYear() === now.getFullYear() && start.getMonth() === now.getMonth()) {
    if (syncing) return count === 1 ? tx('{n} message this month so far', parts) : tx('{n} messages this month so far', parts)
    return count === 1 ? tx('{n} message this month', parts) : tx('{n} messages this month', parts)
  }
  if (syncing) return count === 1 ? tx('{n} message since {since} so far', parts) : tx('{n} messages since {since} so far', parts)
  return count === 1 ? tx('{n} message since {since}', parts) : tx('{n} messages since {since}', parts)
}

const dateInSentence = (date: string) => shortDate(date, { inSentence: true }).replace(/ /g, '\u00a0')
