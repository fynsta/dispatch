import { Copy, Ellipsis, Eye, Mails, Paperclip, SquarePen } from 'lucide-react'
import type { CSSProperties, MouseEvent } from 'react'
import { displayName, type Account, type Person, type PersonFile, type PersonInfo, type Summary } from './api'
import { shortDate } from './MessageList'
import { Avatar, hueFor, size } from './Reader'
import { AccountBadge } from './Sidebar'
import { titled, useKey } from './keys'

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
  onQuickLook?: (file: PersonFile) => void
  /** A click on their picture or name, a right-click on them, or …: what can be done with them, at `at`. */
  onMenu?: (at: { x: number; y: number }) => void
}

/** Who the other person in the conversation is, and what you have to do with each other, beside the reader; see PERSON.md. */
export function PersonPanel({ person, people, info, rows, accounts, isOwn, selected, over, always, onPerson, onWrite, onSearch, onOpen, onCopy, onQuickLook, onMenu }: Props) {
  const key = useKey()
  const address = person.address?.toLowerCase() ?? ''
  const name = info?.name || displayName(person)
  const firstName = name.split(/\s+/)[0]
  const work = [info?.title, info?.organization ?? info?.department].filter(Boolean).join(' · ')
  const place = work || info?.domain
  const conversations = rows.filter((r) => r.kind === 'conversation')
  const files = rows.filter((r) => r.kind === 'file')
  const shown = people.slice(0, PEOPLE)
  const marks = (row: PersonRow) => ({ 'data-selected': (selected !== null && rows[selected] === row) || undefined })
  // A click opens the menu under what was clicked, a right-click at the pointer.
  const menu = (e: MouseEvent<HTMLElement>) => {
    if (!onMenu) return
    e.preventDefault()
    const box = e.currentTarget.getBoundingClientRect()
    onMenu(e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: box.left, y: box.bottom + 4 })
  }

  return (
    <aside className={['person', over && 'over', always && 'always'].filter(Boolean).join(' ')} aria-label={name}>
      {people.length > 1 && (
        <div className="people" aria-label="People in this conversation">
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

      {onMenu ? (
        <button className="profile" title={titled(`What to do with ${firstName}`, key('person-menu'))} aria-haspopup="menu" onClick={menu} onContextMenu={menu}>
          <Avatar person={{ name, address }} large />
          <h2>{name}</h2>
        </button>
      ) : (
        <>
          <Avatar person={{ name, address }} large />
          <h2>{name}</h2>
        </>
      )}
      <button className="address" title="Copy address" onClick={() => onCopy(address)}>
        <span>{address}</span>
        <Copy size={13} />
      </button>
      {info && info.addresses.length > 0 && <div className="also">also {info.addresses.slice(0, 2).join(', ')}</div>}
      {place && (
        <div className="org">
          <span className="badge" style={{ '--hue': hueFor(info?.domain ?? place) } as CSSProperties} aria-hidden>
            {(info?.organization || info?.domain || place)[0].toUpperCase()}
          </span>
          <span>{place}</span>
        </div>
      )}
      <div className="person-actions">
        {!info?.bulk && (
          <button title={`Write to ${firstName}  C`} onClick={onWrite}>
            <SquarePen size={14} /> Write
          </button>
        )}
        <button title={`All mail with ${firstName}  /`} onClick={() => onSearch(`with:${address}`)}>
          <Mails size={14} /> All mail
        </button>
        {onMenu && (
          <button className="more" title={titled('More', key('person-menu'))} aria-label={`More for ${firstName}`} aria-haspopup="menu" onClick={menu}>
            <Ellipsis size={14} />
          </button>
        )}
      </div>

      {info && info.count > 0 && (
        <section className="numbers">
          <div>
            <strong>{info.count}</strong> {info.count === 1 ? 'message' : 'messages'} since {since(info.since!)}
            {info.syncing && ' so far'}
          </div>
          {!info.bulk && (
            <div className="muted small">
              {[info.fromThem.last && `Last from them ${shortDate(info.fromThem.last)}`, info.fromYou.last ? `from you ${shortDate(info.fromYou.last)}` : 'You haven’t written to them']
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
        </section>
      )}

      {conversations.length > 0 && (
        <section>
          <h3>
            Conversations
            <button className="link" onClick={() => onSearch(`with:${address}`)}>
              All mail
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
                  <span>{m.subject || '(no subject)'}</span>
                </span>
                <span className="when">{shortDate(m.date)}</span>
                <span className="gist">
                  {isOwn(m.from) && 'You: '}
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
            Files
            <button className="link" onClick={() => onSearch(`with:${address} has:attachment`)}>
              All files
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
                    title="Quick Look  Space"
                    aria-label={`Quick Look ${file.name}`}
                    onClick={(e) => (e.stopPropagation(), onQuickLook(file))}
                  >
                    <Eye size={13} />
                  </button>
                )}
                <span className="gist">{[size(file.size), file.fromYou && 'from you', shortDate(file.date)].filter(Boolean).join(' · ')}</span>
              </div>
            )
          })}
        </section>
      )}
    </aside>
  )
}

/** When mail with someone started: the month, and the year where it isn't this one. */
function since(iso: string) {
  const date = new Date(iso)
  return date.toLocaleDateString(undefined, date.getFullYear() === new Date().getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' })
}
