import { AlarmClock, ArrowUpRight, Check, ChevronRight, CircleCheck, Forward, GitBranch, MailOpen, Reply, Star, Trash2 } from 'lucide-react'
import { Fragment, useEffect, useRef, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { displayName, FEEDS, type GroupAddress, type Person, type Summary } from '../api'
import { tipsOf } from './branches'
import { groupOf, useGroupAddresses } from '../people/groups'
import { locale, t } from '../i18n'
import { clock } from '../times'
import type { Thread } from './threads'
import { titled, useKey } from '../keys'
import { mac } from '../platform'
import { useAppearance } from './appearance'
import { FeedIcon } from '../settings/Feeds'
import { Avatar } from '../components/Avatar'
import { Empty, type EmptyKind } from '../components/EmptyArt'

type Props = {
  threads: Thread[]
  index: number
  checked: (thread: Thread) => boolean
  selecting: boolean
  isOwn: (person: Person) => boolean
  /** In All accounts, the account each conversation is in, by the name and color it has in Dispatch. */
  accountTag?: (accountId: string) => { label: string; hue: number } | undefined
  /** In search results, which folder a conversation was found in, where that is not the one being looked at. */
  folderLabel?: (thread: Thread) => string | undefined
  /** On Gmail, the labels a conversation has but the one being looked at, by name, each with its color if it has one. */
  labels?: (thread: Thread) => { name: string; color?: string }[]
  /** A label clicked, to show its list; by its folder's path, which is its name. */
  onLabel?: (thread: Thread, path: string) => void
  /** For a feed's item, the version of its site's icon, which comfortable rows show in place of the sender's picture; none for a feed without one. */
  feedIcon?: (thread: Thread) => string | null | undefined
  /** In Snoozed, when each conversation comes back, shown in place of its date. */
  wake?: (thread: Thread) => string | undefined
  /** A conversation one of the user's drafts answers, marked Draft after who is in it, as Gmail does. */
  drafted?: (thread: Thread) => boolean
  /** A conversation the user has answered the newest message of, marked with an arrow before who is in it, as Apple Mail does. */
  answered?: (thread: Thread) => boolean
  /** One whose newest message from someone else the user has forwarded, marked with an arrow the other way. */
  forwarded?: (thread: Thread) => boolean
  /** How many messages a conversation has, its answers in Sent and the like too, where that is known; else those listed. */
  size?: (thread: Thread) => number | undefined
  /** A conversation with an open task made from it: what the task is, for its mark. */
  task?: (thread: Thread) => string | undefined
  /**
   * With Settings → Appearance listing conversations with their messages: whether one is opened out, its messages, oldest
   * first, opening or folding it, and opening it at one of them.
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
  /** What the list is empty of, which picks the drawing over the line; a folder's if not said. */
  emptyKind?: EmptyKind
  /** A line over the rows, such as Trash's Clear Trash. */
  banner?: ReactNode
  /** What a search found beside the mail, such as events: over the rows, and over the line saying none were found. */
  found?: ReactNode
  onOpen: (index: number) => void
  /** A right-click on a conversation, at the pointer's place. */
  onMenu?: (index: number, x: number, y: number) => void
  /** The pointer is on a conversation, which may be opened next. */
  onHover?: (thread: Thread) => void
  onCheck: (index: number, event: MouseEvent) => void
  /** A conversation dragged, to drop on a folder in the sidebar; and the drag over, dropped or not. */
  onDrag?: (index: number, event: DragEvent<HTMLElement>) => void
  onDragEnd?: () => void
  onMore: () => void
  onDone: (thread: Thread) => void
  /** Whether a conversation is never marked done, as a draft or one in Sent, Done, Spam or Trash, so its row offers no Done. */
  doneless?: (thread: Thread) => boolean
  onStar: (thread: Thread) => void
  onDelete: (thread: Thread) => void
}

/** The page the newest message of a conversation that names one points to, as Gmail shows beside it in the list. */
export const actionOf = (thread: Thread) => [...thread.messages].reverse().find((m) => m.action)?.action ?? null

export function MessageList({ threads, index, checked, selecting, isOwn, accountTag, folderLabel, labels, onLabel, feedIcon, wake, drafted, answered, forwarded, size, task, openedOut, loading, hasMore, empty, emptyKind = 'folder', banner, found, onOpen, onMenu, onHover, onCheck, onDrag, onDragEnd, onMore, onDone, doneless, onStar, onDelete }: Props) {
  const key = useKey()
  const groups = useGroupAddresses()
  // Comfortable rows show who wrote with their picture, over the subject and the start of the newest message.
  const { density = 'comfortable', listing = 'row' } = useAppearance()
  const roomy = density === 'comfortable'
  const list = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  // The next older page loads while the end is still three screens down, so scrolling never waits for it. Measured from
  // what the list scrolls in, `main`: a margin on the window would stop at main's edge.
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
        <Empty kind={emptyKind}>{empty}</Empty>
      </div>
    ) : (
      <Empty kind={emptyKind}>{empty}</Empty>
    )

  // What VoiceOver says of a row, its words in the order they show, as the keys stay on the page and never on the row.
  const spokenOf = (thread: Thread) =>
    spoken(thread, {
      isOwn,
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
      <div className="rows" role="listbox" aria-label={t('Conversations')} aria-multiselectable={selecting || undefined}>
        {threads.map((thread, i) => {
          const wakes = wake?.(thread)
          const tag = accountTag?.(thread.accountId)
          const labelled = labels?.(thread) ?? []
          const action = actionOf(thread)
          const tasked = task?.(thread)
          const count = Math.max(size?.(thread) ?? 0, thread.messages.length)
          // With their messages, a conversation of several opens out; as a row, one where more than one branch has
          // something unread shows the newest of each, which the snippet alone would hide.
          const opens = listing === 'messages' && !!openedOut && count > 1
          const open = opens && openedOut.isOpen(thread)
          const tips = listing === 'row' && roomy ? tipsOf(thread.messages).filter((m) => !m.seen) : []
          return (
            <Fragment key={thread.id}>
            <div
              className={`list-row${thread.seen ? '' : ' unread'}`}
              role="option"
              aria-label={spokenOf(thread)}
              aria-selected={i === index}
              aria-checked={selecting ? checked(thread) : undefined}
              data-selected={i === index || undefined}
              data-checked={checked(thread) || undefined}
              // ⌘-click, Ctrl-click off the Mac, picks a conversation, ⇧-click every one from the last picked.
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
              {roomy && (feedIcon?.(thread) ? <span className="avatar small feed-avatar"><FeedIcon id={thread.latest.feed!} icon={feedIcon(thread)} size={20} /></span> : <Avatar person={face(thread, isOwn)} small />)}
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
                <People thread={thread} isOwn={isOwn} size={size?.(thread)} groups={groups} />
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
                      <strong>{isOwn(m.from) ? t('me') : displayName(m.from).split(/[\s@]/)[0]}</strong>
                      <span className="snippet">{m.snippet}</span>
                    </span>
                  ))}
                </span>
              )}
              {/* The end of the row: labels, task, date and star, which the buttons take the place of on hover. Its star
                  is last, where the Star button shows, so it stays put; a row without one keeps its place. */}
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
                {tasked && <CircleCheck className="has-task" size={13} aria-label={tasked}><title>{tasked}</title></CircleCheck>}
                {wakes ? (
                  <span className="date wakes" title={t('Comes back {when}', { when: wakes })}>
                    <AlarmClock size={12} /> {wakes}
                  </span>
                ) : (
                  <span className="date">{shortDate(thread.date)}</span>
                )}
                <span className="star-slot">{thread.starred && <Star className="star" size={14} />}</span>
              </span>
              <span className="quick" onClick={(e) => e.stopPropagation()}>
                {/* Feed items are never done, only read; drafts are sent or deleted, and Sent, All mail, Done, Spam and Trash are never done: greyed out there. */}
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
                {/* Newest first, as Outlook lists them; a click opens the conversation at that one. */}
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
      {/* J and K move the selection while focus stays on the page, so the row they land on is read out from here. */}
      <div className="visually-hidden announce" aria-live="polite" aria-atomic="true">{current ? spokenOf(current) : ''}</div>
      <div ref={end} className="end">{hasMore && <span className="spinner" />}</div>
    </div>
  )
}

/** The nearest element around `element` that scrolls, or null for the window. */
function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  return null
}

/** Someone a row names alone, as whom the mail a forward passes on is from: the user as Me. */
const nameOf = (person: Person, isOwn: (person: Person) => boolean) => (isOwn(person) ? t('Me') : displayName(person))

/** Who is in a conversation, each once, by first name where there are several messages, the user as me. */
function namesOf(thread: Thread, isOwn: (person: Person) => boolean) {
  const names: string[] = []
  for (const m of thread.messages) {
    const name = isOwn(m.from) ? t('me') : thread.messages.length > 1 ? displayName(m.from).split(/[\s@]/)[0] : displayName(m.from)
    if (!names.includes(name)) names.push(name)
  }
  return names
}

type Marks = { isOwn: (person: Person) => boolean; size?: number; drafted?: boolean; answered?: boolean; forwarded?: boolean; wakes?: string; task?: string }

/** A row in words, for a screen reader: unread, who (all of them, as … says nothing aloud), how many, the subject, its marks, and when. */
export function spoken(thread: Thread, { isOwn, size, drafted, answered, forwarded, wakes, task }: Marks) {
  const count = Math.max(size ?? 0, thread.messages.length)
  return [
    !thread.seen && t('Unread'),
    thread.latest.draft ? `${t('Draft')} ${thread.latest.to.map(displayName).join(', ')}` : namesOf(thread, isOwn).join(', '),
    !thread.latest.draft && count > 1 && t('{n} messages', { n: count }),
    drafted && t('Draft'),
    thread.subject || t('(no subject)'),
    thread.latest.origin && t('Forwarded from {name}', { name: nameOf(thread.latest.origin, isOwn) }),
    answered && t('Answered'),
    forwarded && t('Forwarded'),
    thread.starred && t('Starred'),
    task && t('Task: {task}', { task }),
    wakes ? t('Comes back {when}', { when: wakes }) : shortDate(thread.date),
  ]
    .filter(Boolean)
    .join(', ')
}

/** Who is in a conversation: one name, two, or the first and the last with how many messages; a draft shows whom it is to. */
function People({ thread, isOwn, size, groups }: { thread: Thread; isOwn: (person: Person) => boolean; size?: number; groups: Map<string, GroupAddress> }) {
  if (thread.latest.draft) {
    return (
      <>
        <span className="draft-tag">{t('Draft')}</span> {thread.latest.to.map(displayName).join(', ')}
      </>
    )
  }
  const count = Math.max(size ?? 0, thread.messages.length)
  const names = namesOf(thread, isOwn)
  const shown = names.length > 2 ? `${names[0]} … ${names.at(-1)}` : names.join(', ')
  // Mail that came to you through a group says which, as Gmail's lists say "via".
  const group = groupOf(thread.latest.to, isOwn, groups)
  return (
    <>
      {shown}
      {group && <span className="muted to-group">{t('to {group}', { group: group.name || group.address })}</span>}
      {count > 1 && <span className="number">{count}</span>}
    </>
  )
}

/** Whom a row's picture shows: the last other person to write, or for a draft whom it is to. */
function face(thread: Thread, isOwn: (person: Person) => boolean): Person {
  if (thread.latest.draft) return thread.latest.to[0] ?? thread.latest.from
  return thread.messages.findLast((m) => !isOwn(m.from))?.from ?? thread.latest.from
}

/** Time for today, day and month for this year, the date before. */
export function shortDate(iso: string) {
  const date = new Date(iso)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return clock(date)
  if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
  return date.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: '2-digit' })
}

/** A Gmail label on a conversation, in its color, as Gmail shows it; with `onClick`, a button that shows the label's list. */
export function Label({ name, color, onClick }: { name: string; color?: string; onClick?: () => void }) {
  const style = color ? ({ '--label': color } as CSSProperties) : undefined
  if (!onClick) return <span className="tag label" style={style}>{name}</span>
  return (
    <button
      className="tag label"
      style={style}
      title={t('Show {name}', { name })}
      // A click on a row opens its conversation; on its label, the label's list instead.
      onClick={(e) => (e.stopPropagation(), onClick())}
    >
      {name}
    </button>
  )
}
