import { AtSign, Check, Clock, Copy, Ellipsis, Eye, Mails, MessagesSquare, Paperclip, SquarePen, UserPen, Users, X } from 'lucide-react'
import { useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { withAll } from './Contacts'
import { ContactFacts } from './ContactFacts'
import { AllowAccess } from '../settings/Access'
import { displayName, type Account, type Person, type PersonFile, type PersonInfo, type Summary, type Whereabouts } from '../api'
import { placeName, wallOf } from '../calendar/calendar'
import { placed, useZones, whyThere } from '../calendar/zones'
import { ZonePicker } from '../calendar/ZonePicker'
import { groupKind } from './groups'
import { shortDate } from '../mail/MessageList'
import { Avatar } from '../components/Avatar'
import { hueFor } from '../../../server/colors.ts'
import { AccountBadge } from '../mail/Sidebar'
import { locale, t, tn, tx } from '../i18n'
import { titled, useKey } from '../keys'
import { clock } from '../times'
import { size } from '../mail/reading'
import { Action } from '../mail/Toolbar'
import { HeadActions } from '../components/SectionHead'

/** A line of the panel the keys go up and down while they are in it: a conversation, or a file. */
export type PersonRow = { kind: 'conversation'; summary: Summary } | { kind: 'file'; file: PersonFile }

// The conversations shown, and the others in the conversation shown as pictures above the name.
const CONVERSATIONS = 5
const PEOPLE = 6

/** The conversations and files the panel lists, without the conversation that is open, which the reader shows already. */
export function rowsOf(info: PersonInfo | null, open: { threadId: string | null; ids: string[] }): PersonRow[] {
  if (!info || info.bulk) return []
  const isOpen = (c: PersonInfo['conversations'][number]) => (c.threadId && c.threadId === open.threadId) || c.ids.some((id) => open.ids.includes(id))
  const inOpen = (m: Summary) => (m.threadId && m.threadId === open.threadId) || open.ids.includes(m.messageId ?? '')
  return [
    ...info.conversations
      .filter((c) => !isOpen(c))
      .slice(0, CONVERSATIONS)
      .map((c): PersonRow => ({ kind: 'conversation', summary: c.latest })),
    ...info.files.filter((f) => !inOpen(f.message)).map((file): PersonRow => ({ kind: 'file', file })),
  ]
}

type Props = {
  /** Whose panel it is, as the open message names them, until /api/person says more. */
  person: Person
  /** Everyone else in the conversation, the one shown among them. */
  people: Person[]
  info: PersonInfo | null
  rows: PersonRow[]
  accounts: Account[]
  isOwn: (p: Person) => boolean
  /** The row the keys are on while they are in the panel; null while they are in the conversation. */
  selected: number | null
  /** Shown over the conversation, in a window too narrow for both. */
  over: boolean
  /** Shown whatever the window's width, beside Contacts. */
  always?: boolean
  onPerson: (p: Person) => void
  onWrite: () => void
  onSearch: (query: string) => void
  onOpen: (row: PersonRow) => void
  onCopy: (address: string) => void
  /** An account allowed what shows more of them, as who is in a group: what the panel shows is asked again. */
  onAllowed?: () => void
  onQuickLook?: (file: PersonFile) => void
  /** A click on their picture or name, a right-click on them, or …: what can be done with them, at `at`. */
  onMenu?: (at: { x: number; y: number }) => void
  /** Hides the panel beside the mail. */
  onClose?: () => void
  /** A message to one of their addresses but the one shown. */
  onWriteTo?: (address: string) => void
  /** Done, for their message that waits for your answer. */
  onDone?: (message: Summary) => void
  /** Edit contact, for a saved one; and the form, in place of what the panel shows, while it is edited. */
  onEdit?: () => void
  editor?: ReactNode
  /** What People shows of them besides: above their conversations, their meetings; `after` their files, their groups and where they are saved. */
  children?: ReactNode
  after?: ReactNode
}

/** Who the other person in the conversation is, and what you have to do with each other, beside the reader; see PERSON.md. */
export function PersonPanel({ person, people, info, rows, accounts, isOwn, selected, over, always, onPerson, onWrite, onSearch, onOpen, onCopy, onQuickLook, onMenu, onClose, onAllowed, onWriteTo, onDone, onEdit, editor, children, after }: Props) {
  const key = useKey()
  const address = person.address?.toLowerCase() ?? ''
  const name = info?.name || displayName(person)
  const firstName = name.split(/\s+/)[0]
  const group = info?.group ?? null
  const work = [info?.title, info?.organization ?? info?.department].filter(Boolean).join(' · ')
  // A group address works nowhere and lives in no time zone.
  const place = group ? '' : work || info?.domain
  // Nor does mail from a list or a machine.
  const { picked } = useZones()
  const where = info && !info.bulk && !group ? placed(picked, info.address, info.whereabouts) : null
  const conversations = rows.filter((r) => r.kind === 'conversation')
  const files = rows.filter((r) => r.kind === 'file')
  const shown = people.slice(0, PEOPLE)
  const allMail = withAll({ address, addresses: info?.addresses })
  const marks = (row: PersonRow) => ({ 'data-selected': (selected !== null && rows[selected] === row) || undefined })
  // A click opens the menu under what was clicked, a right-click at the pointer.
  const menu = (e: MouseEvent<HTMLElement>) => {
    if (!onMenu) return
    e.preventDefault()
    const box = e.currentTarget.getBoundingClientRect()
    onMenu(e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: box.left, y: box.bottom + 4 })
  }

  if (editor)
    return (
      <aside className={['person', over && 'over', always && 'always'].filter(Boolean).join(' ')} aria-label={name}>
        {editor}
      </aside>
    )

  return (
    <aside className={['person', over && 'over', always && 'always'].filter(Boolean).join(' ')} aria-label={name}>
      <div className="person-tools">
        {people.length > 1 && (
          <div className="people" aria-label={t('People in this conversation')}>
            {shown.map((p) => (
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
            {people.length > PEOPLE && <span className="more">+{people.length - PEOPLE}</span>}
          </div>
        )}
        {onMenu && !always && (
          <button className="icon" title={titled(t('More'), key('person-menu'))} aria-label={t('More for {name}', { name: firstName })} aria-haspopup="menu" onClick={menu}>
            <Ellipsis size={16} />
          </button>
        )}
        {onClose && !always && (
          <button className="icon" title={titled(t('Hide person'), key('person-panel'))} aria-label={t('Hide person')} onClick={onClose}>
            <X size={16} />
          </button>
        )}
      </div>
      {/* In People, what is done to the one picked stands in the window's head, as it does for a task or an event. */}
      {always && (
        <HeadActions label={name}>
          {!info?.bulk && <Action icon={<SquarePen size={18} />} label={t('Write to {name}', { name: firstName })} onClick={onWrite} />}
          <Action icon={<Mails size={18} />} label={t('All mail with {name}', { name: firstName })} keys={key('people-open')} onClick={() => onSearch(allMail)} />
          {onEdit && info?.savedIn && <Action icon={<UserPen size={18} />} label={t('Edit contact')} keys={key('people-edit')} onClick={onEdit} />}
          {onMenu && <Action icon={<Ellipsis size={18} />} label={t('More for {name}', { name: firstName })} keys={key('people-menu')} onClick={menu} />}
        </HeadActions>
      )}

      <header className="person-head">
        {onMenu ? (
          <button className="profile" title={titled(t('What to do with {name}', { name: firstName }), key('person-menu'))} aria-haspopup="menu" onClick={menu} onContextMenu={menu}>
            <Avatar person={{ name, address }} large />
            <h2>{name}</h2>
          </button>
        ) : (
          <>
            <Avatar person={{ name, address }} large />
            <h2>{name}</h2>
          </>
        )}
        <button className="address" title={t('Copy address')} onClick={() => onCopy(address)}>
          <span>{address}</span>
          <Copy size={13} />
        </button>
      </header>

      {!always && (
        <div className="person-actions">
          {!info?.bulk && (
            <button className="write" title={t('Write to {name}  C', { name: firstName })} onClick={onWrite}>
              <SquarePen size={15} /> {t('Write')}
            </button>
          )}
          <button title={t('All mail with {name}  /', { name: firstName })} onClick={() => onSearch(allMail)}>
            <Mails size={15} /> {t('All mail')}
          </button>
        </div>
      )}

      {(place || group || where || (info && (info.addresses.length > 0 || info.count > 0 || info.details))) && (
        <dl className="person-facts">
          {group && (
            <div>
              <dt aria-label={t('Group')}>
                <Users size={15} />
              </dt>
              <dd>
                <div>{[groupKind(group.kind), group.size != null && tn(group.size, '{n} person', '{n} people')].filter(Boolean).join(' · ')}</div>
                <div className="muted small">
                  {group.you === true
                    ? t('You’re in it')
                    : group.you === false
                      ? t('You aren’t in it')
                      : group.kind === 'directory'
                        ? t('The directory doesn’t say who is in it')
                        : group.kind === 'learnt'
                          ? t('Mail from several people came to you through it')
                          : t('Who is in it, only your organisation’s admin can let Dispatch see')}
                </div>
                {group.allow && accounts.some((a) => a.id === group.allow) && (
                  <AllowAccess account={accounts.find((a) => a.id === group.allow)!} permission="group-members" onAllowed={() => onAllowed?.()} />
                )}
              </dd>
            </div>
          )}
          {place && (
            <div>
              <dt aria-label={t('Works at')}>
                <span className="badge" style={{ '--hue': hueFor(info?.domain ?? place) } as CSSProperties} aria-hidden>
                  {(info?.organization || info?.domain || place)[0].toUpperCase()}
                </span>
              </dt>
              <dd className="org">{place}</dd>
            </div>
          )}
          {info && where && <TheirTime info={info} where={where} />}
          {info && info.addresses.length > 0 && (
            <div>
              <dt aria-label={t('Their addresses')}>
                <AtSign size={15} />
              </dt>
              {/* Each of their addresses, the one last used first; a click writes to it. */}
              <dd className="person-lines">
                {info.used.map((u) => (
                  <button key={u.address} title={t('Write to {address}', { address: u.address })} disabled={!onWriteTo} onClick={() => onWriteTo?.(u.address)}>
                    <span>{u.address}</span>
                    {u.last && <span className="muted small">{t('used {when}', { when: together(shortDate(u.last)) })}</span>}
                  </button>
                ))}
              </dd>
            </div>
          )}
          {info?.details && <ContactFacts details={info.details} onCopy={onCopy} />}
          {info && info.count > 0 && (
            <div>
              <dt aria-label={t('Mail')}>
                <MessagesSquare size={15} />
              </dt>
              <dd>
                <div className="numbers">{counted(info.count, since(info.since!), info.syncing)}</div>
                {!info.bulk && (
                  <div className="muted small">
                    {[
                      info.fromThem.last && t('Last from them {when}', { when: together(shortDate(info.fromThem.last)) }),
                      info.fromYou.last ? t('from you {when}', { when: together(shortDate(info.fromYou.last)) }) : t('You haven’t written to them'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
                {info.unanswered && (
                  <div className="person-waits">
                    <button className="person-waits-open" onClick={() => onOpen({ kind: 'conversation', summary: info.unanswered! })}>
                      {t('Their last message waits for your answer')}
                    </button>
                    {onDone && (
                      <button className="person-done" title={t('It needs no answer: mark it done')} onClick={() => onDone(info.unanswered!)}>
                        <Check size={13} /> {t('Done')}
                      </button>
                    )}
                  </div>
                )}
              </dd>
            </div>
          )}
        </dl>
      )}

      {children}

      {group?.members && group.members.length > 0 && (
        <section>
          <h3>{t('In it')}</h3>
          {group.members.map((m) => (
            <button key={m.address} className="entry member" title={t('All mail with {name}  /', { name: m.name || m.address })} onClick={() => onSearch(`with:${m.address}`)}>
              <Avatar person={m} small />
              <span className="title">
                <span>{m.name || m.address}</span>
              </span>
              {m.name && <span className="gist">{m.address}</span>}
            </button>
          ))}
          {group.size != null && group.size > group.members.length && <p className="muted small">{t('and {n} more', { n: group.size - group.members.length })}</p>}
        </section>
      )}

      {conversations.length > 0 && (
        <section>
          <h3>
            {t('Conversations')}
            <button className="link" onClick={() => onSearch(`with:${address}`)}>
              {t('All mail')}
            </button>
          </h3>
          {conversations.map((row) => {
            const m = (row as Extract<PersonRow, { kind: 'conversation' }>).summary
            const account = accounts.length > 1 ? accounts.find((a) => a.id === m.accountId) : undefined
            return (
              <button key={m.id} className={m.seen ? 'entry' : 'entry unread'} onClick={() => onOpen(row)} {...marks(row)}>
                <span className="title">
                  {!m.seen && <span className="dot" />}
                  {account && <AccountBadge account={account} />}
                  <span>{m.subject || t('(no subject)')}</span>
                </span>
                <span className="when">{shortDate(m.date)}</span>
                <span className="gist">
                  {isOwn(m.from) && t('You: ')}
                  {m.snippet}
                </span>
              </button>
            )
          })}
        </section>
      )}

      {files.length > 0 && (
        <section>
          <h3>
            {t('Files')}
            <button className="link" onClick={() => onSearch(`with:${address} has:attachment`)}>
              {t('All files')}
            </button>
          </h3>
          {files.map((row, i) => {
            const file = (row as Extract<PersonRow, { kind: 'file' }>).file
            return (
              <div key={`${file.message.id} ${i}`} className="entry attached" role="button" tabIndex={0} onClick={() => onOpen(row)} {...marks(row)}>
                <Paperclip size={14} />
                <span className="title">
                  <span>{file.name}</span>
                </span>
                {onQuickLook && (
                  <button
                    className="icon small"
                    title={t('Quick Look  Space')}
                    aria-label={t('Quick Look {name}', { name: file.name })}
                    onClick={(e) => (e.stopPropagation(), onQuickLook(file))}
                  >
                    <Eye size={13} />
                  </button>
                )}
                <span className="gist">{[size(file.size), file.fromYou && t('from you'), shortDate(file.date)].filter(Boolean).join(' · ')}</span>
              </div>
            )
          })}
        </section>
      )}

      {after}
    </aside>
  )
}

/**
 * The time where they are, while it isn't yours: where Dispatch guesses they are (`info.whereabouts`), or picked; it moves
 * on with the clock, says in its tooltip what says they are there, and picks their zone.
 */
function TheirTime({ info, where }: { info: PersonInfo; where: Whereabouts }) {
  const { pick } = useZones()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(timer)
  }, [])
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
          title={`${placeName(where, now)}\n${whyThere(where)}`}
          onChange={(zone) => pick(info.address, zone === info.whereabouts?.zone ? null : zone)}
        >
          {t('{time} for them', { time })}
        </ZonePicker>
      </dd>
    </div>
  )
}

/**
 * What the clock says in `zone` when it is `now` here: "16:40", "02:10 tomorrow"; null where it says what yours does.
 */
export function theirTime(zone: string, now: Date) {
  const there = wallOf(now, zone)
  const mine = wallOf(now)
  if (there.date === mine.date && there.time === mine.time) return null
  const time = clock(new Date(`${there.date}T${there.time}:00`))
  const days = Math.round((Date.parse(there.date) - Date.parse(mine.date)) / 86_400_000)
  return days > 0 ? t('{time} tomorrow', { time }) : days < 0 ? t('{time} yesterday', { time }) : time
}

/** How much mail there is with someone, and since when: all of it, or what has synced so far. */
function counted(count: number, from: string, syncing: boolean) {
  const parts = { n: <strong key="n">{count}</strong>, since: from }
  if (syncing) return count === 1 ? tx('{n} message since {since} so far', parts) : tx('{n} messages since {since} so far', parts)
  return count === 1 ? tx('{n} message since {since}', parts) : tx('{n} messages since {since}', parts)
}

/** A date kept on one line: "Oct 19" never split after "Oct". */
const together = (date: string) => date.replace(/ /g, '\u00a0')

/** When mail with someone started: the month, and the year where it isn't this one. */
function since(iso: string) {
  const date = new Date(iso)
  return date.toLocaleDateString(locale(), date.getFullYear() === new Date().getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' })
}
