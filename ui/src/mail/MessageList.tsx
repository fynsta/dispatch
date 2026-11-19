import { AlarmClock, ArrowUpRight, Check, ChevronRight, CircleCheck, Forward, GitBranch, MailOpen, Paperclip, Reply, Star, Trash2 } from 'lucide-react'
import { Fragment, useEffect, useRef, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { displayName, FEEDS } from '../api'
import { tipsOf } from './branches'
import { groupOf, useGroupAddresses } from '../people/groups'
import { locale, t } from '../i18n'
import { clock } from '../times'
import { filesOf, type Thread } from './threads'
import { attachmentCount, FileKind, FileName } from '../components/FileCard'
import { titled, useKey } from '../keys'
import { useSelectedInView } from '../listKeys'
import { mac } from '../platform'
import { useAppearance } from './appearance'
import { SenderAvatar } from '../components/Avatar'
import { Empty, type EmptyKind } from '../components/EmptyArt'
import { useRowMotion } from '../useRowMotion'
import type { GroupAddress } from '../../../server/api/people.js'
import type { Person, Summary } from '../../../server/api/mail.js'

type Props = {
  threads: Thread[]
  index: number
  checked: (thread: Thread) => boolean
  selecting: boolean
  isOwn: (person: Person) => boolean
  /** In All accounts: the account tag (name and hue, as in Dispatch) for each conversation. */
  accountTag?: (accountId: string) => { label: string; hue: number } | undefined
  /** In search results: the folder a conversation was found in, when it isn't the one being viewed. */
  folderLabel?: (thread: Thread) => string | undefined
  /** On Gmail: the conversation's labels other than the one being viewed, each with its color if it has one. */
  labels?: (thread: Thread) => { name: string; color?: string }[]
  /** A label was clicked; `path` is its folder path, which equals its name. */
  onLabel?: (thread: Thread, path: string) => void
  /** For a feed item, the version of its site's icon, shown in comfortable rows instead of the sender's picture; none if the feed has no icon. */
  feedIcon?: (thread: Thread) => string | null | undefined
  /** In Snoozed: when each conversation comes back, shown instead of its date. */
  wake?: (thread: Thread) => string | undefined
  /** Whether one of the user's drafts answers this conversation; it gets a Draft tag after the names. */
  drafted?: (thread: Thread) => boolean
  /** Whether the user has answered the newest message of the conversation; marked with an arrow before the names. */
  answered?: (thread: Thread) => boolean
  /** Whether the user has forwarded the newest message from someone else; marked with an arrow the other way. */
  forwarded?: (thread: Thread) => boolean
  /** Message count of a conversation, including replies in Sent and the like when known; otherwise the listed ones. */
  size?: (thread: Thread) => number | undefined
  /** The title of an open task made from the conversation, if any (shown as its mark). */
  task?: (thread: Thread) => string | undefined
  /**
   * With Settings → Appearance set to list conversations with their messages: whether a conversation is opened out,
   * its messages oldest first, how to open or fold it, and how to open the conversation at one message.
   */
  openedOut?: {
    isOpen: (thread: Thread) => boolean
    messagesOf: (thread: Thread) => Summary[]
    onToggle: (thread: Thread, open: boolean) => void
    onOpenAt: (index: number, message: Summary) => void
  }
  loading: boolean
  hasMore: boolean
  empty: string
  /** What the list is empty of; picks the illustration above the message (a folder's by default). */
  emptyKind?: EmptyKind
  /** Whether the list was just emptied by acting on it, which its drawing marks. */
  emptied?: boolean
  /** A line above the rows, such as Trash's Clear Trash. */
  banner?: ReactNode
  /** Non-mail search results (such as events), shown above the rows and above the "nothing found" message. */
  found?: ReactNode
  onOpen: (index: number) => void
  /** Right-click on a conversation, with the pointer position. */
  onMenu?: (index: number, x: number, y: number) => void
  /** The pointer is over a conversation, which may be opened next. */
  onHover?: (thread: Thread) => void
  onCheck: (index: number, event: MouseEvent) => void
  /** A conversation drag started, for dropping on a sidebar folder; `onDragEnd` fires when the drag ends, dropped or not. */
  onDrag?: (index: number, event: DragEvent<HTMLElement>) => void
  onDragEnd?: () => void
  onMore: () => void
  onDone: (thread: Thread) => void
  /** Whether a conversation can never be marked done (a draft, or in Sent, Done, Spam or Trash); its row then has no Done button. */
  doneless?: (thread: Thread) => boolean
  /** Whether this is Sent, where a row names whom the user's mail went to rather than who wrote it. */
  sent?: boolean
  onStar: (thread: Thread) => void
  onDelete: (thread: Thread) => void
}

/** The action (page link) named by the newest message that has one; shown beside the row like Gmail's. */
export const actionOf = (thread: Thread) => [...thread.messages].reverse().find((m) => m.action)?.action ?? null

export function MessageList({ threads, index, checked, selecting, isOwn, accountTag, folderLabel, labels, onLabel, feedIcon, wake, drafted, answered, forwarded, size, task, openedOut, loading, hasMore, empty, emptyKind = 'folder', emptied, banner, found, onOpen, onMenu, onHover, onCheck, onDrag, onDragEnd, onMore, onDone, doneless, sent, onStar, onDelete }: Props) {
  const key = useKey()
  const groups = useGroupAddresses()
  // Comfortable rows show the sender's picture, with the subject and snippet of the newest message.
  const { density = 'comfortable', listing = 'row' } = useAppearance()
  const roomy = density === 'comfortable'
  const list = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const ghosts = useRef<HTMLDivElement>(null)

  useSelectedInView(list, index)
  useRowMotion(rows, ghosts, threads)

  // Loads the next older page while the end is still three screens away, so scrolling never waits. The root is the
  // scrolling element (`main`): a margin on the window would stop at main's edge.
  useEffect(() => {
    if (!end.current || !hasMore) return
    const root = scrollerOf(end.current)
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && onMore(), { root, rootMargin: '0px 0px 300% 0px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [hasMore, onMore])

  if (!threads.length && loading) return <div className="empty"><span className="spinner" /></div>
  if (!threads.length && !hasMore)
    return found ? (
      <div className="list">
        {found}
        <Empty kind={emptyKind} emptied={emptied}>{empty}</Empty>
      </div>
    ) : (
      <Empty kind={emptyKind} emptied={emptied}>{empty}</Empty>
    )

  // What a screen reader says for a row, in display order; focus stays on the page, never on the row.
  const spokenOf = (thread: Thread) =>
    spoken(thread, {
      isOwn,
      sent,
      size: size?.(thread),
      drafted: drafted?.(thread),
      answered: answered?.(thread),
      forwarded: forwarded?.(thread),
      wakes: wake?.(thread),
      task: task?.(thread),
    })
  const current = threads[index]

  return (
    <div className={['list', roomy && 'roomy', selecting && 'selecting'].filter(Boolean).join(' ')} ref={list}>
      {banner}
      {found}
      <div className="rows" ref={rows} role="listbox" aria-label={t('Conversations')} aria-multiselectable={selecting || undefined}>
        <div className="row-ghosts" ref={ghosts} aria-hidden />
        {threads.map((thread, i) => {
          const wakes = wake?.(thread)
          const tag = accountTag?.(thread.accountId)
          const labelled = labels?.(thread) ?? []
          const action = actionOf(thread)
          const tasked = task?.(thread)
          const count = Math.max(size?.(thread) ?? 0, thread.messages.length)
          // In the messages listing, a conversation of several messages can open out; in the row listing, one with
          // unread mail on more than one branch shows each branch's newest message, which the snippet alone would hide.
          const opens = listing === 'messages' && !!openedOut && count > 1
          const open = opens && openedOut.isOpen(thread)
          const tips = listing === 'row' && roomy ? tipsOf(thread.messages).filter((m) => !m.seen) : []
          const files = filesOf(thread)
          return (
            <Fragment key={thread.id}>
            <div
              className={`list-row${thread.seen ? '' : ' unread'}`}
              data-id={thread.id}
              role="option"
              aria-label={spokenOf(thread)}
              aria-selected={i === index}
              aria-checked={selecting ? checked(thread) : undefined}
              data-selected={i === index || undefined}
              data-checked={checked(thread) || undefined}
              // ⌘-click (Ctrl-click off the Mac) picks a conversation; ⇧-click picks every one since the last picked.
              onClick={(e) => ((mac ? e.metaKey : e.ctrlKey) || e.shiftKey ? onCheck(i, e) : onOpen(i))}
              onMouseEnter={() => onHover?.(thread)}
              onContextMenu={onMenu && ((e) => (e.preventDefault(), onMenu(i, e.clientX, e.clientY)))}
              draggable={!!onDrag}
              onDragStart={onDrag && ((e) => onDrag(i, e))}
              onDragEnd={onDragEnd}
            >
              <button className="pick" title={titled(t('Select'), key('select'))} aria-label={t('Select')} onClick={(e) => (e.stopPropagation(), onCheck(i, e))}>
                <span className="dot" />
                <span className="box">{checked(thread) && <Check size={11} strokeWidth={3} />}</span>
              </button>
              {roomy && <SenderAvatar person={face(thread, isOwn, sent)} feed={thread.latest.feed} icon={feedIcon?.(thread)} small />}
              <span className="sender">
                {answered?.(thread) && (
                  <Reply className="answered" size={12} aria-label={t('Answered')}>
                    <title>{t('Answered')}</title>
                  </Reply>
                )}
                {forwarded?.(thread) && (
                  <Forward className="answered" size={12} aria-label={t('Forwarded')}>
                    <title>{t('Forwarded')}</title>
                  </Forward>
                )}
                {opens && (
                  <button
                    className="opener"
                    aria-expanded={open}
                    aria-label={open ? t('Hide its messages') : t('Show its messages')}
                    title={titled(open ? t('Hide its messages') : t('Show its messages'), key(open ? 'fold-in' : 'open-out'))}
                    onClick={(e) => (e.stopPropagation(), openedOut.onToggle(thread, !open))}
                  >
                    <ChevronRight size={14} />
                  </button>
                )}
                <People thread={thread} isOwn={isOwn} sent={sent} size={size?.(thread)} groups={groups} />
                {drafted?.(thread) && <span className="draft-tag">{t('Draft')}</span>}
              </span>
              <span className="line">
                <span className="subject">{thread.subject || t('(no subject)')}</span>
                {thread.latest.origin && (
                  <span className="list-origin" title={t('Forwarded from {name}', { name: nameOf(thread.latest.origin, isOwn) })}>
                    <Forward size={11} aria-hidden />
                    <span>{nameOf(thread.latest.origin, isOwn)}</span>
                  </span>
                )}
                {tips.length < 2 && <span className="snippet">{thread.latest.snippet}</span>}
                {roomy && files.length > 0 && <RowFiles files={files} />}
                {action && (
                  <a
                    className="row-action"
                    href={action.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={titled(action.url, key('browser'))}
                    draggable={false}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {action.name || t('View page')}
                    <ArrowUpRight size={12} />
                  </a>
                )}
              </span>
              {tips.length > 1 && (
                <span className="tips">
                  {tips.slice(0, 3).map((m) => (
                    <span key={m.id} className="tip">
                      <GitBranch size={12} aria-hidden />
                      <strong>{isOwn(m.from) ? t('me') : firstNameOf(m.from)}</strong>
                      <span className="snippet">{m.snippet}</span>
                    </span>
                  ))}
                </span>
              )}
              {/* The row's end: labels, task, date and star; the hover buttons replace it. The star slot is last, where the
                  Star button appears, so it stays put (and is reserved in rows without a star). */}
              <span className="row-end">
                {(tag || folderLabel || labelled.length > 0) && (
                  <span className="tags">
                    {labelled.map((l) => (
                      <Label key={l.name} {...l} onClick={onLabel && (() => onLabel(thread, l.name))} />
                    ))}
                    {folderLabel?.(thread) && <span className="tag">{folderLabel(thread)}</span>}
                    {tag && (
                      <span className="tag account" style={{ '--hue': tag.hue } as CSSProperties}>
                        {tag.label}
                      </span>
                    )}
                  </span>
                )}
                {!roomy && files.length > 0 && (
                  <Paperclip className="has-files" size={13} aria-label={attachmentCount(files.length)}>
                    <title>{attachmentCount(files.length)}</title>
                  </Paperclip>
                )}
                {tasked && <CircleCheck className="has-task" size={13} aria-label={tasked}><title>{tasked}</title></CircleCheck>}
                {wakes ? (
                  <span className="date wakes" title={t('Comes back {when}', { when: wakes })}>
                    <AlarmClock size={12} /> {wakes}
                  </span>
                ) : thread.woke ? (
                  <span className="date wakes woke" title={t('Back from snoozing')}>
                    <AlarmClock size={12} /> {t('Snoozed · {when}', { when: shortDate(thread.date) })}
                  </span>
                ) : (
                  <span className="date">{shortDate(thread.date)}</span>
                )}
                <span className="star-slot">{thread.starred && <Star className="star" size={14} />}</span>
              </span>
              <span className="quick" onClick={(e) => e.stopPropagation()}>
                {/* Feed items are only marked read, never done. Drafts are sent or deleted, and nothing in Sent, All mail, Done, Spam or Trash is done, so Done is disabled there. */}
                {thread.accountId !== FEEDS ? (
                  <button title={titled(t('Done'), key('done'))} aria-label={t('Done')} disabled={thread.messages.every((m) => m.draft) || doneless?.(thread)} onClick={() => onDone(thread)}>
                    <Check size={15} />
                  </button>
                ) : (
                  !thread.seen && (
                    <button title={titled(t('Mark read'), key('done'))} onClick={() => onDone(thread)}>
                      <MailOpen size={15} />
                    </button>
                  )
                )}
                <button title={titled(t('Delete'), key('delete'))} aria-label={t('Delete')} onClick={() => onDelete(thread)}>
                  <Trash2 size={15} />
                </button>
                <button title={titled(t('Star'), key('star'))} aria-label={t('Star')} aria-pressed={thread.starred} onClick={() => onStar(thread)}>
                  <Star size={14} className={thread.starred ? 'star' : undefined} />
                </button>
              </span>
            </div>
            {open && (
              <div className="row-messages" role="group" aria-label={t('Messages of {subject}', { subject: thread.subject || t('(no subject)') })}>
                {/* Newest first, like Outlook; clicking opens the conversation at that message. */}
                {openedOut.messagesOf(thread).toReversed().map((m) => (
                  <button key={m.id} className={`row-message${m.seen || m.draft ? '' : ' unread'}`} role="option" aria-selected={false} onClick={() => openedOut.onOpenAt(i, m)}>
                    <span className="row-message-who">{m.draft ? <span className="draft-tag">{t('Draft')}</span> : isOwn(m.from) ? t('me') : displayName(m.from)}</span>
                    <span className="snippet">{m.snippet}</span>
                    <span className="date">{shortDate(m.date)}</span>
                  </button>
                ))}
              </div>
            )}
            </Fragment>
          )
        })}
      </div>
      {/* J and K move the selection while focus stays on the page, so the new row is announced from here. */}
      <div className="visually-hidden announce" aria-live="polite" aria-atomic="true">{current ? spokenOf(current) : ''}</div>
      <div ref={end} className="end">{hasMore && <span className="spinner" />}</div>
    </div>
  )
}

/** The nearest scrolling ancestor of `element`; null means the window. */
function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  return null
}

/** A person's name for a row, with the user shown as Me (used for the original sender of a forward). */
const nameOf = (person: Person, isOwn: (person: Person) => boolean) => (isOwn(person) ? t('Me') : displayName(person))

const firstNameOf = (person: Person) => displayName(person).split(/[\s@]/)[0]

/** The distinct senders in a conversation, by first name when there are several messages, the user as "me". */
function namesOf(thread: Thread, isOwn: (person: Person) => boolean) {
  const names: string[] = []
  for (const m of thread.messages) {
    const name = isOwn(m.from) ? t('me') : thread.messages.length > 1 ? firstNameOf(m.from) : displayName(m.from)
    if (!names.includes(name)) names.push(name)
  }
  return names
}

/** Whom the user's own messages in a conversation went to, besides the user, each once, by first name when there are several. */
function recipientsOf(thread: Thread, isOwn: (person: Person) => boolean) {
  const people = new Map<string, Person>()
  for (const m of thread.messages) if (isOwn(m.from)) for (const p of m.to) if (!isOwn(p)) people.set(p.address?.toLowerCase() ?? p.name ?? '', p)
  return [...people.values()].map((p) => (people.size > 1 ? firstNameOf(p) : displayName(p)))
}

/** The names a row gives: in Sent whom the user's mail went to ("To Anna"), otherwise, or when it went to no one else, who wrote. */
function whoOf(thread: Thread, isOwn: (person: Person) => boolean, sent?: boolean) {
  const to = sent ? recipientsOf(thread, isOwn) : []
  return to.length ? { to: true, names: to } : { to: false, names: namesOf(thread, isOwn) }
}

type Marks = { isOwn: (person: Person) => boolean; sent?: boolean; size?: number; drafted?: boolean; answered?: boolean; forwarded?: boolean; wakes?: string; task?: string }

/** A row's screen-reader text: unread, all the senders (an ellipsis isn't read aloud), message count, subject, marks, and date. */
export function spoken(thread: Thread, { isOwn, sent, size, drafted, answered, forwarded, wakes, task }: Marks) {
  const count = Math.max(size ?? 0, thread.messages.length)
  const who = whoOf(thread, isOwn, sent)
  return [
    !thread.seen && t('Unread'),
    thread.latest.draft ? `${t('Draft')} ${thread.latest.to.map(displayName).join(', ')}` : who.to ? t('To {names}', { names: who.names.join(', ') }) : who.names.join(', '),
    !thread.latest.draft && count > 1 && t('{n} messages', { n: count }),
    drafted && t('Draft'),
    thread.subject || t('(no subject)'),
    thread.latest.origin && t('Forwarded from {name}', { name: nameOf(thread.latest.origin, isOwn) }),
    answered && t('Answered'),
    forwarded && t('Forwarded'),
    thread.starred && t('Starred'),
    filesOf(thread).length > 0 && attachmentCount(filesOf(thread).length),
    task && t('Task: {task}', { task }),
    wakes ? t('Comes back {when}', { when: wakes }) : shortDate(thread.date),
    thread.woke && t('Back from snoozing'),
  ]
    .filter(Boolean)
    .join(', ')
}

/** A conversation's newest file after its preview, and how many more it has. */
function RowFiles({ files: [first, ...more] }: { files: NonNullable<Summary['files']> }) {
  return (
    <span className="row-files">
      <span className="row-file" title={first.name}>
        <FileKind filename={first.name} contentType={first.type} />
        <FileName filename={first.name} className="row-file-name" />
      </span>
      {more.length > 0 && <span className="row-files-more">+{more.length}</span>}
    </span>
  )
}

/** The names shown for a conversation: one, two, or the first and last with the message count; a draft, and in Sent the user's mail, shows its recipients. */
function People({ thread, isOwn, sent, size, groups }: { thread: Thread; isOwn: (person: Person) => boolean; sent?: boolean; size?: number; groups: Map<string, GroupAddress> }) {
  if (thread.latest.draft) {
    return (
      <>
        <span className="draft-tag">{t('Draft')}</span> {thread.latest.to.map(displayName).join(', ')}
      </>
    )
  }
  const count = Math.max(size ?? 0, thread.messages.length)
  const { to, names } = whoOf(thread, isOwn, sent)
  const shown = names.length > 2 ? `${names[0]} … ${names.at(-1)}` : names.join(', ')
  // Mail received through a group says which group.
  const group = !to && groupOf(thread.latest.to, isOwn, groups)
  return (
    <>
      {to ? t('To {names}', { names: shown }) : shown}
      {group && <span className="muted to-group">{t('to {group}', { group: group.name || group.address })}</span>}
      {count > 1 && <span className="number">{count}</span>}
    </>
  )
}

/** The person a row's picture shows: the last sender who isn't the user, or a draft's first recipient, or in Sent whom the user last wrote to. */
function face(thread: Thread, isOwn: (person: Person) => boolean, sent?: boolean): Person {
  if (thread.latest.draft) return thread.latest.to[0] ?? thread.latest.from
  const wroteTo = sent && thread.messages.findLast((m) => isOwn(m.from))?.to.find((p) => !isOwn(p))
  if (wroteTo) return wroteTo
  return thread.messages.findLast((m) => !isOwn(m.from))?.from ?? thread.latest.from
}

/** The time for today, day and month for this year, otherwise the short numeric date. */
export function shortDate(iso: string) {
  const date = new Date(iso)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return clock(date)
  if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
  return date.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: '2-digit' })
}

/** A Gmail label on a conversation, in its color; with `onClick` it is a button that shows the label's list. */
export function Label({ name, color, onClick }: { name: string; color?: string; onClick?: () => void }) {
  const style = color ? ({ '--label': color } as CSSProperties) : undefined
  if (!onClick) return <span className="tag label" style={style}>{name}</span>
  return (
    <button
      className="tag label"
      style={style}
      title={t('Show {name}', { name })}
      // Clicking the row opens its conversation; clicking the label opens the label's list instead.
      onClick={(e) => (e.stopPropagation(), onClick())}
    >
      {name}
    </button>
  )
}
