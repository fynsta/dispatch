import { AlarmClock, ArrowUpRight, Check, ChevronRight, CircleCheck, Forward, GitBranch, MailOpen, Paperclip, Reply, Star, Trash2, type LucideIcon } from 'lucide-react'
import { classes } from '../classes'
import { memo, useRef, type DragEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { isFeed } from './threadFacts'
import { firstNameOf } from '../../../server/text/addresses.ts'
import { tipsOf } from './branches'
import { groupOf, useGroupAddresses } from '../people/groups'
import { size as bytesText } from '../../../server/text/sizes.ts'
import { locale, t, useLanguage } from '../i18n'
import { fullDate, shortDate } from '../times'
import { useNow } from '../useNow'
import { subjectOf, type Thread } from './threads'
import { recipientName, senderName } from './Recipients'
import type { MenuPlace } from '../components/ContextMenu'
import { attachmentCount, FileKind, FileName } from '../components/FileCard'
import { titled, useKey } from '../keys'
import { useAppearance } from '../appearance'
import { SenderAvatar } from '../components/Avatar'
import { AccountMark } from '../components/AccountMark'
import { Label } from '../components/Label'
import { Empty, type EmptyKind } from '../components/EmptyArt'
import { mailEntry, type Entry } from '../list/entries'
import { EntryList, ListRow } from '../list/EntryList'
import { Marked } from '../search/Marked'
import type { GroupAddress } from '../../../server/api/people.ts'
import type { Person } from '../../../server/api/person.ts'
import type { Summary } from '../../../server/api/mail.ts'
import type { Account } from '../../../server/api/accounts.ts'

type Props = {
  threads: Thread[]
  selectedId: string | null
  checked: (thread: Thread) => boolean
  selecting: boolean
  isOwn: (person: Person) => boolean
  accountTag?: (accountId: string) => AccountTag | undefined
  folderLabel?: (thread: Thread) => string | undefined
  labels?: (thread: Thread) => Tag[]
  onLabel?: (thread: Thread, path: string) => void
  feedIcon?: (thread: Thread) => string | null | undefined
  wake?: (thread: Thread) => string | undefined
  drafted?: (thread: Thread) => boolean
  answered?: (thread: Thread) => boolean
  forwarded?: (thread: Thread) => boolean
  size?: (thread: Thread) => number | undefined
  showsBytes?: boolean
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
  onMenu?: (index: number, at: MenuPlace) => void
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

type QuickId = 'done' | 'read' | 'delete' | 'star'

type QuickLooks = { label: string; available: boolean }

type QuickActions = Record<QuickId, QuickLooks & { run: () => void }>

const looks = ({ label, available }: QuickLooks) => ({ label, available })

const looksOf = ({ done, read, delete: deleting, star }: QuickActions) => ({ done: looks(done), read: looks(read), delete: looks(deleting), star: looks(star) })

type Tag = { name: string; color?: string }

type AccountTag = { label: string; account: Account }

type Files = Thread['files']

type Marks = { wakes?: string; size?: number; drafted?: boolean; answered?: boolean; forwarded?: boolean; task?: string; bytes?: string }

export function MessageList(props: Props) {
  const { threads, selectedId, checked, selecting, isOwn, accountTag, folderLabel, labels, onLabel, feedIcon, wake, drafted, answered, forwarded, size, showsBytes, task, openedOut, onOpenMessage, loading, hasMore, empty, emptyKind = 'folder', emptied, banner, entries, entryRow, onMenu, onDrag, onMore, quick, sent } = props
  const list = useRef(props)
  list.current = props
  const groups = useGroupAddresses()
  const { density, listing } = useAppearance()
  const now = useNow()
  const roomy = density === 'comfortable'

  const shown = entries ?? threads.map(mailEntry)
  if (!shown.length && loading) return <div className="empty"><span className="spinner" /></div>
  if (!shown.length && !hasMore) return <Empty kind={emptyKind} emptied={emptied}>{empty}</Empty>

  const marksOf = (thread: Thread): Marks => ({
    wakes: wake?.(thread),
    size: size?.(thread),
    drafted: drafted?.(thread),
    answered: answered?.(thread),
    forwarded: forwarded?.(thread),
    task: task?.(thread),
    bytes: showsBytes && thread.attachedBytes ? bytesText(thread.attachedBytes, { t, locale }) : undefined,
  })
  const current = shown.find((e) => e.id === selectedId)

  function conversationRow(thread: Thread, id: string) {
    const marks = marksOf(thread)
    const opened = listing === 'messages' && thread.count(marks.size) > 1 ? openedOut : undefined
    const open = opened?.isOpen(thread)
    return (
      <>
        <ConversationRow
          thread={thread}
          id={id}
          selected={id === selectedId}
          checked={checked(thread)}
          selecting={selecting}
          marks={marks}
          labels={labels?.(thread) ?? []}
          folder={folderLabel?.(thread)}
          account={accountTag?.(thread.accountId)}
          feedIcon={feedIcon?.(thread)}
          quick={looksOf(quick(thread))}
          open={open}
          isOwn={isOwn}
          sent={sent}
          groups={groups}
          now={now}
          hasMenu={!!onMenu}
          draggable={!!onDrag}
          opensLabels={!!onLabel}
          list={list}
        />
        {opened && open && <RowMessages thread={thread} messages={opened.messagesOf(thread)} isOwn={isOwn} onOpen={(m) => onOpenMessage?.(threads.indexOf(thread), m.id)} />}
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
      announce={current?.kind === 'mail' ? spoken(current.thread, marksOf(current.thread), isOwn, sent, now) : ''}
      more={{ has: hasMore, load: onMore }}
    />
  )
}

type RowProps = Pick<Props, 'selecting' | 'isOwn' | 'sent'> & {
  thread: Thread
  id: string
  selected: boolean
  checked: boolean
  marks: Marks
  labels: Tag[]
  folder: string | undefined
  account: AccountTag | undefined
  feedIcon: string | null | undefined
  quick: Record<QuickId, QuickLooks>
  open: boolean | undefined
  groups: Map<string, GroupAddress>
  now: Date
  hasMenu: boolean
  draggable: boolean
  opensLabels: boolean
  list: RefObject<Props>
}

const ConversationRow = memo(function ConversationRow({ thread, id, selected, checked, selecting, marks, labels, folder, account, feedIcon, quick, open, isOwn, sent, groups, now, hasMenu, draggable, opensLabels, list }: RowProps) {
  useLanguage()
  const { density, listing } = useAppearance()
  const roomy = density === 'comfortable'
  const index = () => list.current.threads.indexOf(thread)
  const { files, latest } = thread
  const { foundIn } = latest
  const otherFiles = files.filter((file) => file.name !== foundIn?.name)
  const tips = listing === 'row' && roomy ? tipsOf(thread.messages).filter((m) => !m.seen) : []
  return (
    <ListRow
      id={id}
      className={`list-row${thread.seen ? '' : ' unread'}`}
      aria-label={spoken(thread, marks, isOwn, sent, now)}
      selected={selected}
      checked={checked}
      selecting={selecting}
      onClick={() => list.current.onOpen(index())}
      onCheck={(range) => list.current.onCheck(index(), range)}
      pick={{ key: 'select' }}
      onMouseEnter={() => list.current.onHover?.(thread)}
      onMenu={hasMenu ? (at) => list.current.onMenu?.(index(), at) : undefined}
      draggable={draggable}
      onDragStart={(e) => list.current.onDrag?.(index(), e)}
      onDragEnd={() => list.current.onDragEnd?.()}
    >
      {roomy && <SenderAvatar person={thread.face(isOwn, sent)} feed={latest.feed} icon={feedIcon} small />}
      <span className="sender">
        {marks.answered && <TitledIcon icon={Reply} className="answered" size={12} label={t('Answered')} />}
        {marks.forwarded && <TitledIcon icon={Forward} className="answered" size={12} label={t('Forwarded')} />}
        {open !== undefined && <MessagesOpener open={open} onToggle={() => list.current.openedOut?.onToggle(thread, !open)} />}
        <People thread={thread} isOwn={isOwn} sent={sent} size={marks.size} groups={groups} />
        {marks.drafted && <span className="draft-tag">{t('Draft')}</span>}
      </span>
      <span className="line">
        <span className="subject">
          <Marked text={subjectOf(thread.subject)} />
        </span>
        {latest.origin && <ForwardedFrom origin={latest.origin} isOwn={isOwn} />}
        {foundIn && <RowFile file={foundIn} onOpen={() => list.current.onOpenFile(latest, foundIn.name)} />}
        {tips.length < 2 && (
          <span className="snippet" title="">
            <Marked text={latest.snippet} />
          </span>
        )}
        {roomy && otherFiles.length > 0 && <RowFiles files={otherFiles} onOpenFile={(message, name) => list.current.onOpenFile(message, name)} />}
        <RowAction thread={thread} />
      </span>
      {tips.length > 1 && <RowTips tips={tips} isOwn={isOwn} />}
      <span className="row-end">
        <RowTags labels={labels} folder={folder} account={account} onLabel={opensLabels ? (path) => list.current.onLabel?.(thread, path) : undefined} />
        {!roomy && files.length > 0 && <TitledIcon icon={Paperclip} className="has-files" size={13} label={attachmentCount(files.length)} />}
        {marks.task && <TitledIcon icon={CircleCheck} className="has-task" size={13} label={marks.task} />}
        {marks.bytes && <span className="row-bytes">{marks.bytes}</span>}
        <RowDate thread={thread} wakes={marks.wakes} now={now} />
        <span className="star-slot">{thread.starred && <Star className="star" size={14} />}</span>
      </span>
      <QuickButtons thread={thread} actions={quick} onRun={(action) => list.current.quick(thread)[action].run()} />
    </ListRow>
  )
}, alike)

const isData = (value: unknown): value is Record<string, unknown> => Array.isArray(value) || (!!value && Object.getPrototypeOf(value) === Object.prototype)

function alike(was: unknown, now: unknown): boolean {
  if (was === now) return true
  if (!isData(was) || !isData(now) || Array.isArray(was) !== Array.isArray(now)) return false
  const keys = Object.keys(was)
  return keys.length === Object.keys(now).length && keys.every((key) => alike(was[key], now[key]))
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
  const action = thread.newestWith((m) => m.action)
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
  labels: Tag[]
  folder?: string
  account?: AccountTag
  onLabel?: (path: string) => void
}

function RowTags({ labels, folder, account, onLabel }: RowTagsProps) {
  if (!account && !folder && !labels.length) return null
  return (
    <span className="tags">
      {labels.map((l) => (
        <Label key={l.name} {...l} onClick={onLabel && (() => onLabel(l.name))} />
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

function RowDate({ thread, wakes, now }: { thread: Thread; wakes?: string; now: Date }) {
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
        <AlarmClock size={12} /> {t('Snoozed · {when}', { when: shortDate(thread.date, { now }) })}
      </span>
    )
  }
  return <span className="date">{shortDate(thread.date, { now })}</span>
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

function QuickButtons({ thread, actions, onRun }: { thread: Thread; actions: Record<QuickId, QuickLooks>; onRun: (action: QuickId) => void }) {
  const key = useKey()
  const button = (id: QuickId, icon: ReactNode) => (
    <button title={titled(actions[id].label, key(id))} aria-label={actions[id].label} disabled={!actions[id].available} onClick={() => onRun(id)}>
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

const whoLine = (to: boolean, names: string) => (to ? t('To {names}', { names }) : names)

function spoken(thread: Thread, { size, drafted, answered, forwarded, wakes, task, bytes }: Marks, isOwn: (person: Person) => boolean, sent: boolean | undefined, now: Date) {
  const { files, latest: { foundIn } } = thread
  const count = thread.count(size)
  const who = thread.who(isOwn, sent)
  return [
    !thread.seen && t('Unread'),
    thread.latest.draft ? `${t('Draft')} ${thread.draftedTo}` : whoLine(who.to, who.names.join(', ')),
    !thread.latest.draft && count > 1 && t('{n} messages', { n: count }),
    drafted && t('Draft'),
    subjectOf(thread.subject),
    thread.latest.origin && t('Forwarded from {name}', { name: senderName(thread.latest.origin, isOwn) }),
    answered && t('Answered'),
    forwarded && t('Forwarded'),
    thread.starred && t('Starred'),
    files.length > 0 && attachmentCount(files.length),
    bytes,
    foundIn && t('Found in {name}', { name: foundIn.name }),
    task && t('Task: {task}', { task }),
    wakes ? t('Comes back {when}', { when: wakes }) : shortDate(thread.date, { now }),
    thread.woke && t('Back from snoozing'),
  ]
    .filter(Boolean)
    .join(', ')
}

const fileOpener = (name: string, open: () => void) => ({ tabIndex: -1, title: name, 'aria-label': name, onClick: (e: MouseEvent) => (e.stopPropagation(), open()) })

function RowFile({ file: { name, type }, onOpen }: { file: { name: string; type: string }; onOpen: () => void }) {
  return (
    <button className="row-file" {...fileOpener(name, onOpen)}>
      <FileKind filename={name} contentType={type} />
      <FileName filename={name} className="row-file-name" />
    </button>
  )
}

function RowFiles({ files: [first, ...more], onOpenFile }: { files: Files; onOpenFile: (message: Summary, name: string) => void }) {
  const open = ({ message, name }: Files[number]) => onOpenFile(message, name)
  return (
    <span className="row-files">
      <RowFile file={first} onOpen={() => open(first)} />
      {more.length > 0 && (
        <button className="row-files-more" {...fileOpener(more[0].name, () => open(more[0]))}>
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
        <span className="draft-tag">{t('Draft')}</span> {thread.draftedTo}
      </>
    )
  }
  const count = thread.count(size)
  const { to, names } = thread.who(isOwn, sent)
  const shown = names.length > 2 ? `${names[0]} … ${names.at(-1)}` : names.join(', ')
  const group = !to && groupOf(thread.latest.to, isOwn, groups)
  return (
    <>
      <Marked text={whoLine(to, shown)} />
      {group && <span className="muted to-group">{t('to {group}', { group: group.name || group.address })}</span>}
      {count > 1 && <span className="number">{count}</span>}
    </>
  )
}
