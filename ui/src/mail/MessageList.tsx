import { AlarmClock, ArrowUpRight, Check, ChevronRight, CircleCheck, Forward, GitBranch, MailOpen, Paperclip, Reply, Star, Trash2 } from 'lucide-react'
import { Fragment, useEffect, useRef, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { isFeed } from './threadFacts'
import { displayName, firstNameOf } from '../../../server/text/addresses.ts'
import { tipsOf } from './branches'
import { groupOf, useGroupAddresses } from '../people/groups'
import { t } from '../i18n'
import { shortDate } from '../times'
import { filesOf, newestFromOthers, newestWith, subjectOf, type Thread } from './threads'
import { recipientName, senderName } from './Recipients'
import { attachmentCount, FileKind, FileName } from '../components/FileCard'
import { commandHeld, titled, useKey } from '../keys'
import { useSelectedInView } from '../listKeys'
import { useAppearance } from '../appearance'
import { SenderAvatar } from '../components/Avatar'
import { Empty, type EmptyKind } from '../components/EmptyArt'
import { useRowMotion } from '../useRowMotion'
import { mailEntry, type Entry } from '../list/entries'
import type { GroupAddress } from '../../../server/api/people.js'
import type { Person, Summary } from '../../../server/api/mail.js'

type Props = {
  threads: Thread[]
  index: number
  checked: (thread: Thread) => boolean
  selecting: boolean
  isOwn: (person: Person) => boolean
  accountTag?: (accountId: string) => { label: string; hue: number } | undefined
  folderLabel?: (thread: Thread) => string | undefined
  labels?: (thread: Thread) => { name: string; color?: string }[]
  onLabel?: (thread: Thread, path: string) => void
  feedIcon?: (thread: Thread) => string | null | undefined
  wake?: (thread: Thread) => string | undefined
  drafted?: (thread: Thread) => boolean
  answered?: (thread: Thread) => boolean
  forwarded?: (thread: Thread) => boolean
  size?: (thread: Thread) => number | undefined
  task?: (thread: Thread) => string | undefined
  openedOut?: {
    isOpen: (thread: Thread) => boolean
    messagesOf: (thread: Thread) => Summary[]
    onToggle: (thread: Thread, open: boolean) => void
    onOpenAt: (index: number, message: Summary) => void
  }
  loading: boolean
  hasMore: boolean
  empty: string
  emptyKind?: EmptyKind
  emptied?: boolean
  banner?: ReactNode
  entries?: Entry[]
  entryRow?: (entry: Entry) => ReactNode
  onOpen: (index: number) => void
  onMenu?: (index: number, x: number, y: number) => void
  onHover?: (thread: Thread) => void
  onCheck: (index: number, event: MouseEvent) => void
  onDrag?: (index: number, event: DragEvent<HTMLElement>) => void
  onDragEnd?: () => void
  onMore: () => void
  quick: (thread: Thread) => Record<'done' | 'read' | 'delete' | 'star', Quick>
  sent?: boolean
}

type Quick = { label: string; available: boolean; run: () => void }

export function MessageList({ threads, index, checked, selecting, isOwn, accountTag, folderLabel, labels, onLabel, feedIcon, wake, drafted, answered, forwarded, size, task, openedOut, loading, hasMore, empty, emptyKind = 'folder', emptied, banner, entries, entryRow, onOpen, onMenu, onHover, onCheck, onDrag, onDragEnd, onMore, quick, sent }: Props) {
  const key = useKey()
  const groups = useGroupAddresses()
  const { density = 'comfortable', listing = 'row' } = useAppearance()
  const roomy = density === 'comfortable'
  const list = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const ghosts = useRef<HTMLDivElement>(null)

  useSelectedInView(list, index)
  useRowMotion(rows, ghosts, threads)

  useEffect(() => {
    if (!end.current || !hasMore) return
    // The root must be the scrolling element: a margin on the window would stop at its edge.
    const root = scrollerOf(end.current)
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && onMore(), { root, rootMargin: '0px 0px 300% 0px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [hasMore, onMore])

  const shown = entries ?? threads.map(mailEntry)
  if (!shown.length && loading) return <div className="empty"><span className="spinner" /></div>
  if (!shown.length && !hasMore) return <Empty kind={emptyKind} emptied={emptied}>{empty}</Empty>
  // The keys and handlers go by a conversation's place among the conversations, whatever else the list shows.
  const indexOf = new Map(threads.map((thread, i) => [thread.id, i]))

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
      <div className="rows" ref={rows} role="listbox" aria-label={t('Conversations')} aria-multiselectable={selecting || undefined}>
        <div className="row-ghosts" ref={ghosts} aria-hidden />
        {shown.map((entry) => {
          if (entry.kind !== 'mail') return <Fragment key={entry.id}>{entryRow?.(entry)}</Fragment>
          const { thread } = entry
          const i = indexOf.get(thread.id)!
          const wakes = wake?.(thread)
          const tag = accountTag?.(thread.accountId)
          const labelled = labels?.(thread) ?? []
          const action = newestWith(thread, (m) => m.action)
          const tasked = task?.(thread)
          const count = messageCount(thread, size?.(thread))
          const opens = listing === 'messages' && !!openedOut && count > 1
          const open = opens && openedOut.isOpen(thread)
          const tips = listing === 'row' && roomy ? tipsOf(thread.messages).filter((m) => !m.seen) : []
          const files = filesOf(thread)
          return (
            <Fragment key={entry.id}>
            <div
              className={`list-row${thread.seen ? '' : ' unread'}`}
              data-id={thread.id}
              role="option"
              aria-label={spokenOf(thread)}
              aria-selected={i === index}
              aria-checked={selecting ? checked(thread) : undefined}
              data-selected={i === index || undefined}
              data-checked={checked(thread) || undefined}
              onClick={(e) => (commandHeld(e) || e.shiftKey ? onCheck(i, e) : onOpen(i))}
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
                <span className="subject">{subjectOf(thread.subject)}</span>
                {thread.latest.origin && (
                  <span className="list-origin" title={t('Forwarded from {name}', { name: senderName(thread.latest.origin, isOwn) })}>
                    <Forward size={11} aria-hidden />
                    <span>{senderName(thread.latest.origin, isOwn)}</span>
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
              <QuickButtons thread={thread} actions={quick(thread)} />
            </div>
            {open && (
              <div className="row-messages" role="group" aria-label={t('Messages of {subject}', { subject: subjectOf(thread.subject) })}>
                {openedOut.messagesOf(thread).toReversed().map((m) => (
                  <button key={m.id} className={`row-message${m.seen || m.draft ? '' : ' unread'}`} role="option" aria-selected={false} onClick={() => openedOut.onOpenAt(i, m)}>
                    <span className="row-message-who">{m.draft ? <span className="draft-tag">{t('Draft')}</span> : recipientName(m.from, isOwn)}</span>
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
      <div className="visually-hidden announce" aria-live="polite" aria-atomic="true">{current ? spokenOf(current) : ''}</div>
      <div ref={end} className="end">{hasMore && <span className="spinner" />}</div>
    </div>
  )
}

function QuickButtons({ thread, actions }: { thread: Thread; actions: Record<'done' | 'read' | 'delete' | 'star', Quick> }) {
  const key = useKey()
  const button = (id: keyof typeof actions, icon: ReactNode) => (
    <button title={titled(actions[id].label, key(id))} aria-label={actions[id].label} disabled={!actions[id].available} onClick={actions[id].run}>
      {icon}
    </button>
  )
  return (
    <span className="quick" onClick={(e) => e.stopPropagation()}>
      {!isFeed(thread) ? button('done', <Check size={15} />) : !thread.seen && button('read', <MailOpen size={15} />)}
      {button('delete', <Trash2 size={15} />)}
      {button('star', <Star size={14} className={thread.starred ? 'star' : undefined} />)}
    </span>
  )
}

function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  return null
}

function namesOf(thread: Thread, isOwn: (person: Person) => boolean) {
  const names: string[] = []
  for (const m of thread.messages) {
    const name = isOwn(m.from) ? t('me') : thread.messages.length > 1 ? firstNameOf(m.from) : displayName(m.from)
    if (!names.includes(name)) names.push(name)
  }
  return names
}

function recipientsOf(thread: Thread, isOwn: (person: Person) => boolean) {
  const people = new Map<string, Person>()
  for (const m of thread.messages) if (isOwn(m.from)) for (const p of m.to) if (!isOwn(p)) people.set(p.address?.toLowerCase() ?? p.name ?? '', p)
  return [...people.values()].map((p) => (people.size > 1 ? firstNameOf(p) : displayName(p)))
}

function whoOf(thread: Thread, isOwn: (person: Person) => boolean, sent?: boolean) {
  const to = sent ? recipientsOf(thread, isOwn) : []
  return to.length ? { to: true, names: to } : { to: false, names: namesOf(thread, isOwn) }
}

const messageCount = (thread: Thread, size?: number) => Math.max(size ?? 0, thread.messages.length)

type Marks = { isOwn: (person: Person) => boolean; sent?: boolean; size?: number; drafted?: boolean; answered?: boolean; forwarded?: boolean; wakes?: string; task?: string }

export function spoken(thread: Thread, { isOwn, sent, size, drafted, answered, forwarded, wakes, task }: Marks) {
  const count = messageCount(thread, size)
  const who = whoOf(thread, isOwn, sent)
  return [
    !thread.seen && t('Unread'),
    thread.latest.draft ? `${t('Draft')} ${thread.latest.to.map(displayName).join(', ')}` : who.to ? t('To {names}', { names: who.names.join(', ') }) : who.names.join(', '),
    !thread.latest.draft && count > 1 && t('{n} messages', { n: count }),
    drafted && t('Draft'),
    subjectOf(thread.subject),
    thread.latest.origin && t('Forwarded from {name}', { name: senderName(thread.latest.origin, isOwn) }),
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

function People({ thread, isOwn, sent, size, groups }: { thread: Thread; isOwn: (person: Person) => boolean; sent?: boolean; size?: number; groups: Map<string, GroupAddress> }) {
  if (thread.latest.draft) {
    return (
      <>
        <span className="draft-tag">{t('Draft')}</span> {thread.latest.to.map(displayName).join(', ')}
      </>
    )
  }
  const count = messageCount(thread, size)
  const { to, names } = whoOf(thread, isOwn, sent)
  const shown = names.length > 2 ? `${names[0]} … ${names.at(-1)}` : names.join(', ')
  const group = !to && groupOf(thread.latest.to, isOwn, groups)
  return (
    <>
      {to ? t('To {names}', { names: shown }) : shown}
      {group && <span className="muted to-group">{t('to {group}', { group: group.name || group.address })}</span>}
      {count > 1 && <span className="number">{count}</span>}
    </>
  )
}

function face(thread: Thread, isOwn: (person: Person) => boolean, sent?: boolean): Person {
  if (thread.latest.draft) return thread.latest.to[0] ?? thread.latest.from
  const wroteTo = sent && thread.messages.findLast((m) => isOwn(m.from))?.to.find((p) => !isOwn(p))
  if (wroteTo) return wroteTo
  return newestFromOthers(thread.messages, isOwn)?.from ?? thread.latest.from
}

export function Label({ name, color, onClick }: { name: string; color?: string; onClick?: () => void }) {
  const style = color ? ({ '--label': color } as CSSProperties) : undefined
  if (!onClick) return <span className="tag label" style={style}>{name}</span>
  return (
    <button
      className="tag label"
      style={style}
      title={t('Show {name}', { name })}
      onClick={(e) => (e.stopPropagation(), onClick())}
    >
      {name}
    </button>
  )
}
