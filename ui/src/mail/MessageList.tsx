import { AlarmClock, ArrowUpRight, Check, ChevronRight, CircleCheck, Forward, GitBranch, MailOpen, Paperclip, Reply, Star, Trash2, type LucideIcon } from 'lucide-react'
import { classes } from '../classes'
import type { DragEvent, ReactNode } from 'react'
import { isFeed } from './threadFacts'
import { displayName, firstNameOf } from '../../../server/text/addresses.ts'
import { tipsOf } from './branches'
import { groupOf, useGroupAddresses } from '../people/groups'
import { t } from '../i18n'
import { fullDate, shortDate } from '../times'
import { filesOf, newestFromOthers, newestWith, subjectOf, writtenTo, type Thread } from './threads'
import { recipientName, senderName } from './Recipients'
import { attachmentCount, FileKind, FileName } from '../components/FileCard'
import { titled, useKey } from '../keys'
import { useAppearance } from '../appearance'
import { SenderAvatar } from '../components/Avatar'
import { AccountMark } from '../components/AccountMark'
import { Label } from '../components/Label'
import { Empty, type EmptyKind } from '../components/EmptyArt'
import { mailEntry, type Entry } from '../list/entries'
import { EntryList, ListRow } from '../list/EntryList'
import type { GroupAddress } from '../../../server/api/people.js'
import type { Person, Summary } from '../../../server/api/mail.js'
import type { Account } from '../../../server/api/accounts.js'

type Props = {
  threads: Thread[]
  selectedId: string | null
  checked: (thread: Thread) => boolean
  selecting: boolean
  isOwn: (person: Person) => boolean
  accountTag?: (accountId: string) => AccountTag | undefined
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
  openedOut?: OpenedOut
  onOpenMessage?: (index: number, messageId: string) => void
  loading: boolean
  hasMore: boolean
  empty: string
  emptyKind?: EmptyKind
  emptied?: boolean
  banner?: ReactNode
  entries?: Entry[]
  entryRow?: (entry: Entry) => ReactNode
  onOpen: (index: number) => void
  onOpenFile: (message: Summary, name: string) => void
  onMenu?: (index: number, x: number, y: number) => void
  onHover?: (thread: Thread) => void
  onCheck: (index: number, range: boolean) => void
  onDrag?: (index: number, event: DragEvent<HTMLElement>) => void
  onDragEnd?: () => void
  onMore: () => void
  quick: (thread: Thread) => QuickActions
  sent?: boolean
}

type OpenedOut = {
  isOpen: (thread: Thread) => boolean
  messagesOf: (thread: Thread) => Summary[]
  onToggle: (thread: Thread, open: boolean) => void
}

type QuickActions = Record<'done' | 'read' | 'delete' | 'star', { label: string; available: boolean; run: () => void }>

type AccountTag = { label: string; account: Account }

type Files = ReturnType<typeof filesOf>

type Marks = { wakes?: string; size?: number; drafted?: boolean; answered?: boolean; forwarded?: boolean; task?: string; files: Files }

export function MessageList({ threads, selectedId, checked, selecting, isOwn, accountTag, folderLabel, labels, onLabel, feedIcon, wake, drafted, answered, forwarded, size, task, openedOut, onOpenMessage, loading, hasMore, empty, emptyKind = 'folder', emptied, banner, entries, entryRow, onOpen, onOpenFile, onMenu, onHover, onCheck, onDrag, onDragEnd, onMore, quick, sent }: Props) {
  const groups = useGroupAddresses()
  const { density = 'comfortable', listing = 'row' } = useAppearance()
  const roomy = density === 'comfortable'

  const shown = entries ?? threads.map(mailEntry)
  if (!shown.length && loading) return <div className="empty"><span className="spinner" /></div>
  if (!shown.length && !hasMore) return <Empty kind={emptyKind} emptied={emptied}>{empty}</Empty>
  const indexOf = new Map(threads.map((thread, i) => [thread.id, i]))

  const marksOf = (thread: Thread): Marks => ({
    wakes: wake?.(thread),
    size: size?.(thread),
    drafted: drafted?.(thread),
    answered: answered?.(thread),
    forwarded: forwarded?.(thread),
    task: task?.(thread),
    files: filesOf(thread),
  })
  const current = shown.find((e) => e.id === selectedId)

  function conversationRow(thread: Thread, id: string) {
    const i = indexOf.get(thread.id)!
    const marks = marksOf(thread)
    const opens = listing === 'messages' && !!openedOut && messageCount(thread, marks.size) > 1
    const open = opens && openedOut.isOpen(thread)
    const tips = listing === 'row' && roomy ? tipsOf(thread.messages).filter((m) => !m.seen) : []
    return (
      <>
        <ListRow
          id={id}
          className={`list-row${thread.seen ? '' : ' unread'}`}
          aria-label={spoken(thread, marks, isOwn, sent)}
          selected={id === selectedId}
          checked={checked(thread)}
          selecting={selecting}
          onClick={() => onOpen(i)}
          onCheck={(range) => onCheck(i, range)}
          pick={{ key: 'select' }}
          onMouseEnter={() => onHover?.(thread)}
          onMenu={onMenu && ((x, y) => onMenu(i, x, y))}
          draggable={!!onDrag}
          onDragStart={onDrag && ((e) => onDrag(i, e))}
          onDragEnd={onDragEnd}
        >
          {roomy && <SenderAvatar person={face(thread, isOwn, sent)} feed={thread.latest.feed} icon={feedIcon?.(thread)} small />}
          <span className="sender">
            {marks.answered && <TitledIcon icon={Reply} className="answered" size={12} label={t('Answered')} />}
            {marks.forwarded && <TitledIcon icon={Forward} className="answered" size={12} label={t('Forwarded')} />}
            {opens && <MessagesOpener open={open} onToggle={() => openedOut.onToggle(thread, !open)} />}
            <People thread={thread} isOwn={isOwn} sent={sent} size={marks.size} groups={groups} />
            {marks.drafted && <span className="draft-tag">{t('Draft')}</span>}
          </span>
          <span className="line">
            <span className="subject">{subjectOf(thread.subject)}</span>
            {thread.latest.origin && <ForwardedFrom origin={thread.latest.origin} isOwn={isOwn} />}
            {tips.length < 2 && <span className="snippet" title="">{thread.latest.snippet}</span>}
            {roomy && marks.files.length > 0 && <RowFiles files={marks.files} onOpenFile={onOpenFile} />}
            <RowAction thread={thread} />
          </span>
          {tips.length > 1 && <RowTips tips={tips} isOwn={isOwn} />}
          <span className="row-end">
            <RowTags thread={thread} labels={labels?.(thread) ?? []} folder={folderLabel?.(thread)} account={accountTag?.(thread.accountId)} onLabel={onLabel} />
            {!roomy && marks.files.length > 0 && <TitledIcon icon={Paperclip} className="has-files" size={13} label={attachmentCount(marks.files.length)} />}
            {marks.task && <TitledIcon icon={CircleCheck} className="has-task" size={13} label={marks.task} />}
            <RowDate thread={thread} wakes={marks.wakes} />
            <span className="star-slot">{thread.starred && <Star className="star" size={14} />}</span>
          </span>
          <QuickButtons thread={thread} actions={quick(thread)} />
        </ListRow>
        {open && <RowMessages thread={thread} messages={openedOut.messagesOf(thread)} isOwn={isOwn} onOpen={(m) => onOpenMessage?.(i, m.id)} />}
      </>
    )
  }

  return (
    <EntryList
      className={classes('list', roomy && 'roomy', selecting && 'selecting')}
      items={shown}
      row={(entry) => (entry.kind === 'mail' ? conversationRow(entry.thread, entry.id) : entryRow?.(entry))}
      selectedId={selectedId}
      label={t('Conversations')}
      multiselectable={selecting}
      banner={banner}
      announce={current?.kind === 'mail' ? spoken(current.thread, marksOf(current.thread), isOwn, sent) : ''}
      more={{ has: hasMore, load: onMore }}
    />
  )
}

function TitledIcon({ icon: Icon, label, className, size }: { icon: LucideIcon; label: string; className: string; size: number }) {
  return (
    <span className={classes('row-icon', className)} role="img" aria-label={label} title={label}>
      <Icon size={size} aria-hidden />
    </span>
  )
}

function MessagesOpener({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const key = useKey()
  const label = open ? t('Hide its messages') : t('Show its messages')
  return (
    <button className="opener" aria-expanded={open} aria-label={label} title={titled(label, key(open ? 'fold-in' : 'open-out'))} onClick={(e) => (e.stopPropagation(), onToggle())}>
      <ChevronRight size={14} />
    </button>
  )
}

function ForwardedFrom({ origin, isOwn }: { origin: Person; isOwn: (person: Person) => boolean }) {
  const name = senderName(origin, isOwn)
  return (
    <span className="list-origin" title={t('Forwarded from {name}', { name })}>
      <Forward size={11} aria-hidden />
      <span>{name}</span>
    </span>
  )
}

function RowAction({ thread }: { thread: Thread }) {
  const key = useKey()
  const action = newestWith(thread, (m) => m.action)
  if (!action) return null
  return (
    <a className="row-action" href={action.url} target="_blank" rel="noopener noreferrer" title={titled(action.url, key('browser'))} draggable={false} onClick={(e) => e.stopPropagation()}>
      {action.name || t('View page')}
      <ArrowUpRight size={12} />
    </a>
  )
}

function RowTips({ tips, isOwn }: { tips: Summary[]; isOwn: (person: Person) => boolean }) {
  return (
    <span className="tips">
      {tips.slice(0, 3).map((m) => (
        <span key={m.id} className="tip">
          <GitBranch size={12} aria-hidden />
          <strong>{isOwn(m.from) ? t('me') : firstNameOf(m.from)}</strong>
          <span className="snippet" title="">{m.snippet}</span>
        </span>
      ))}
    </span>
  )
}

type RowTagsProps = {
  thread: Thread
  labels: { name: string; color?: string }[]
  folder?: string
  account?: AccountTag
  onLabel?: (thread: Thread, path: string) => void
}

function RowTags({ thread, labels, folder, account, onLabel }: RowTagsProps) {
  if (!account && !folder && !labels.length) return null
  return (
    <span className="tags">
      {labels.map((l) => (
        <Label key={l.name} {...l} onClick={onLabel && (() => onLabel(thread, l.name))} />
      ))}
      {folder && <span className="tag">{folder}</span>}
      {account && (
        <span className="list-row-account">
          <AccountMark account={account.account} />
          {account.label}
        </span>
      )}
    </span>
  )
}

function RowDate({ thread, wakes }: { thread: Thread; wakes?: string }) {
  if (wakes) {
    return (
      <span className="date wakes" title={t('Comes back {when}', { when: wakes })}>
        <AlarmClock size={12} /> {wakes}
      </span>
    )
  }
  if (thread.woke) {
    return (
      <span className="date wakes woke" title={t('Back from snoozing')}>
        <AlarmClock size={12} /> {t('Snoozed · {when}', { when: shortDate(thread.date) })}
      </span>
    )
  }
  return <span className="date">{shortDate(thread.date)}</span>
}

function RowMessages({ thread, messages, isOwn, onOpen }: { thread: Thread; messages: Summary[]; isOwn: (person: Person) => boolean; onOpen: (message: Summary) => void }) {
  return (
    <div className="row-messages" role="group" aria-label={t('Messages of {subject}', { subject: subjectOf(thread.subject) })}>
      {messages.toReversed().map((m) => (
        <button key={m.id} className={`row-message${m.seen || m.draft ? '' : ' unread'}`} role="option" aria-selected={false} onClick={() => onOpen(m)}>
          <span className="row-message-who">{m.draft ? <span className="draft-tag">{t('Draft')}</span> : recipientName(m.from, isOwn)}</span>
          <span className="snippet" title="">{m.snippet}</span>
          <span className="date" title={fullDate(m.date)}>{shortDate(m.date)}</span>
        </button>
      ))}
    </div>
  )
}

function QuickButtons({ thread, actions }: { thread: Thread; actions: QuickActions }) {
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

const whoLine = (to: boolean, names: string) => (to ? t('To {names}', { names }) : names)

const draftedTo = (thread: Thread) => thread.latest.to.map(displayName).join(', ')

const messageCount = (thread: Thread, size?: number) => Math.max(size ?? 0, thread.messages.length)

function spoken(thread: Thread, { size, drafted, answered, forwarded, wakes, task, files }: Marks, isOwn: (person: Person) => boolean, sent?: boolean) {
  const count = messageCount(thread, size)
  const who = whoOf(thread, isOwn, sent)
  return [
    !thread.seen && t('Unread'),
    thread.latest.draft ? `${t('Draft')} ${draftedTo(thread)}` : whoLine(who.to, who.names.join(', ')),
    !thread.latest.draft && count > 1 && t('{n} messages', { n: count }),
    drafted && t('Draft'),
    subjectOf(thread.subject),
    thread.latest.origin && t('Forwarded from {name}', { name: senderName(thread.latest.origin, isOwn) }),
    answered && t('Answered'),
    forwarded && t('Forwarded'),
    thread.starred && t('Starred'),
    files.length > 0 && attachmentCount(files.length),
    task && t('Task: {task}', { task }),
    wakes ? t('Comes back {when}', { when: wakes }) : shortDate(thread.date),
    thread.woke && t('Back from snoozing'),
  ]
    .filter(Boolean)
    .join(', ')
}

function RowFiles({ files: [first, ...more], onOpenFile }: { files: Files; onOpenFile: (message: Summary, name: string) => void }) {
  const opener = (file: Files[number]) => ({ tabIndex: -1, title: file.name, 'aria-label': file.name, onClick: () => onOpenFile(file.message, file.name) })
  return (
    <span className="row-files" onClick={(e) => e.stopPropagation()}>
      <button className="row-file" {...opener(first)}>
        <FileKind filename={first.name} contentType={first.type} />
        <FileName filename={first.name} className="row-file-name" />
      </button>
      {more.length > 0 && (
        <button className="row-files-more" {...opener(more[0])}>
          +{more.length}
        </button>
      )}
    </span>
  )
}

function People({ thread, isOwn, sent, size, groups }: { thread: Thread; isOwn: (person: Person) => boolean; sent?: boolean; size?: number; groups: Map<string, GroupAddress> }) {
  if (thread.latest.draft) {
    return (
      <>
        <span className="draft-tag">{t('Draft')}</span> {draftedTo(thread)}
      </>
    )
  }
  const count = messageCount(thread, size)
  const { to, names } = whoOf(thread, isOwn, sent)
  const shown = names.length > 2 ? `${names[0]} … ${names.at(-1)}` : names.join(', ')
  const group = !to && groupOf(thread.latest.to, isOwn, groups)
  return (
    <>
      {whoLine(to, shown)}
      {group && <span className="muted to-group">{t('to {group}', { group: group.name || group.address })}</span>}
      {count > 1 && <span className="number">{count}</span>}
    </>
  )
}

function face(thread: Thread, isOwn: (person: Person) => boolean, sent?: boolean): Person {
  if (thread.latest.draft) return thread.latest.to[0] ?? thread.latest.from
  const mine = sent && thread.messages.findLast((m) => isOwn(m.from))
  const wroteTo = mine && writtenTo(mine, isOwn)
  if (wroteTo) return wroteTo
  return newestFromOthers(thread.messages, isOwn)?.from ?? thread.latest.from
}
