import { CalendarDays, Circle, CircleCheck, Mail, Paperclip, User } from 'lucide-react'
import { classes } from '../classes'
import { useAppearance } from '../appearance'
import type { MenuPlace } from '../components/ContextMenu'
import { SenderAvatar } from '../components/Avatar'
import { FileKind } from '../components/FileCard'
import { useNow } from '../useNow'
import { size } from '../../../server/text/sizes.ts'
import { locale, t } from '../i18n'
import { shortDate, shortWeekday, spanWithinDay } from '../times'
import { senderName } from '../mail/Recipients'
import { subjectOf } from '../mail/threads'
import { dueText, listName } from '../tasks/tasks'
import { titleOf, type Entry } from './entries'
import { ListRow } from './EntryList'
import { Marked } from '../search/Marked'
import type { Account } from '../../../server/api/accounts.ts'
import type { Person } from '../../../server/api/person.ts'
import type { TaskList } from '../../../server/api/tasks.ts'

export type EntryContext = { lists: TaskList[]; accounts: Account[]; isOwn: (person: Person) => boolean }

function entryText(entry: Entry, { lists, accounts, isOwn }: EntryContext, now: Date) {
  const title = titleOf(entry)
  if (entry.kind === 'mail') return { title: subjectOf(title), detail: senderName(entry.thread.latest.from, isOwn), date: shortDate(entry.thread.date), over: false }
  if (entry.kind === 'file') {
    const { from, subject, date } = entry.message
    return { title, detail: [senderName(from, isOwn), subjectOf(subject)].join(' · '), date: shortDate(date), over: false }
  }
  if (entry.kind === 'event') {
    const o = entry.event
    return { title: title || t('Untitled event'), detail: [spanWithinDay(o), o.location].filter(Boolean).join(' · '), date: shortDate(o.start), over: o.isOver(now.getTime()) }
  }
  if (entry.kind === 'task') {
    const task = entry.task
    return { title, detail: listName(task.listIn(lists), accounts), date: task.done ? t('Done') : task.due ? dueText(task.due, now) : '', over: Boolean(task.done) }
  }
  const p = entry.person
  return { title, detail: [p.address, p.organization].filter(Boolean).join(' · '), date: p.last ? shortDate(p.last) : '', over: false }
}

const KIND_ICONS = { mail: Mail, file: Paperclip, event: CalendarDays, task: CircleCheck, person: User }

function KindIcon({ kind }: { kind: Entry['kind'] }) {
  const Icon = KIND_ICONS[kind]
  return <Icon size={13} aria-hidden />
}

export function EntryLine({ entry, context }: { entry: Entry; context: EntryContext }) {
  const { title, detail, date } = entryText(entry, context, useNow())
  return (
    <>
      <KindIcon kind={entry.kind} />
      <span className="name">{title}</span>
      <span className="hint">{detail}</span>
      {date && <time className="when">{date}</time>}
    </>
  )
}

export function EntryRow({ entry, selected, checked, selecting, context, onOpen, onCheck, onMenu }: { entry: Entry; selected: boolean; checked: boolean; selecting: boolean; context: EntryContext; onOpen: () => void; onCheck: (range: boolean) => void; onMenu?: (at: MenuPlace) => void }) {
  const { density } = useAppearance()
  const { title, detail, date, over } = entryText(entry, context, useNow())
  const file = entry.kind === 'file'
  const bytes = file && size(entry.file.size, { t, locale })
  return (
    <ListRow
      id={entry.id}
      className={classes('list-row', 'result-row', over && 'past')}
      aria-label={[title, bytes, detail, date].filter(Boolean).join(', ')}
      selected={selected}
      checked={checked}
      selecting={selecting}
      onClick={onOpen}
      onCheck={onCheck}
      onMenu={onMenu}
      pick={file ? { key: 'select' } : undefined}
    >
      {!file && (
        <span className="pick">
          <KindIcon kind={entry.kind} />
        </span>
      )}
      {density === 'comfortable' && <RowPicture entry={entry} />}
      <span className="sender">
        <Marked text={title} />
      </span>
      <span className="line">
        <span className="snippet">
          <Marked text={detail} />
        </span>
      </span>
      <span className="row-end">
        {bytes && <span className="row-bytes">{bytes}</span>}
        <span className="date">{date}</span>
        <span className="star-slot" />
      </span>
    </ListRow>
  )
}

function RowPicture({ entry }: { entry: Entry }) {
  if (entry.kind === 'mail') return <SenderAvatar person={entry.thread.latest.from} small />
  if (entry.kind === 'file') return <span className="avatar result-lead"><FileKind filename={entry.file.name} contentType={entry.file.type} /></span>
  if (entry.kind === 'person') return <SenderAvatar person={{ name: entry.person.name, address: entry.person.address }} small />
  if (entry.kind === 'task') return <span className="avatar result-lead">{entry.task.done ? <CircleCheck size={18} /> : <Circle size={18} />}</span>
  const day = new Date(entry.event.startMs)
  return (
    <span className="avatar result-lead result-day">
      <small>{shortWeekday(day)}</small>
      {day.getDate()}
    </span>
  )
}
