import { ArrowDown, CornerDownRight, Forward, Pencil, Quote, Reply, ReplyAll, Send, ShieldCheck, Trash2 } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { isFeed } from './threadFacts'
import { displayName } from '../../../server/text/addresses.ts'
import { useAsked } from '../useCalled'
import type { QuickLook } from './FileViewer'
import { ConversationAsk } from '../ai/ConversationAsk'
import { SuggestedTasks } from '../ai/SuggestedTasks'
import { foreign, useTranslated, type Translatable, type Translating } from '../ai/Translation'
import { sameLanguage } from '../../../server/translation/translators.ts'
import { SenderAvatar } from '../components/Avatar'
import { useAppearance } from '../appearance'
import { answeredBy, asTree, lanesOf } from './branches'
import { isQuoted, withQuoted, type QuotedSummary } from './quoted'
import { answeringMissing } from '../../../server/mail/answering.ts'
import type { Bodies } from './bodies'
import { Action } from '../components/Action'
import { useContextMenu } from '../components/ContextMenu'
import { FileCount } from '../components/FileCard'
import type { ReplyKind } from '../compose/drafts'
import { Label } from '../components/Label'
import { fromOthers, newestFromOthers, oldestFirst, subjectOf, type Thread } from './threads'
import { t, tn, tx } from '../i18n'
import { describe, fullDate, shortDate } from '../times'
import { FindBar } from '../components/FindBar'
import { useConversationFind } from './useConversationFind'
import { useArrivals } from './useArrivals'
import type { Trashed } from './useTrashed'
import { titled, useKey } from '../keys'
import { stepped } from '../listKeys'
import { isScroll, scrollBox, type Scroll } from '../scrolling'
import { MessageBody } from './MessageBody'
import { FIELDS, Named, Recipients, recipientName, senderName, type Field } from './Recipients'
import { linkCommands, pageLink, type Images } from './reading'
import { shownHost } from '../../../server/net/hosts.ts'
import type { EventDraft, Invite } from '../../../server/api/calendar.ts'
import type { BookedEvent } from '../../../server/api/bookings.ts'
import type { Message, Summary } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'
import type { TaskSuggestion } from '../../../server/api/ai.ts'
import type { VoiceState } from '../../../server/api/voice.ts'

const NO_TRASHED: Trashed = { messages: [], shown: false, toggle: () => {} }
const UNTRANSLATABLE: Translatable = { by: 'ai', translates: () => false }

export type Answering = { message: Summary; part?: string }

export type ReaderAction ='next-message' | 'previous-message' | 'open-all' | 'recipients' | 'files' | 'find' | 'close-find' | 'ai' | 'ai-tasks' | 'translate' | Scroll

export type ReaderControl = {
  act: (id: ReaderAction) => boolean
  focused: () => Summary | undefined
  show: (id: string) => void
  answering: () => Answering | undefined
  printable: (one?: boolean) => { messages: Summary[] }
}

export type Props = {
  thread: Thread
  conversation: Summary[]
  trashed?: Trashed
  isOwn: (p: Person) => boolean
  bodies: Bodies
  images: Images
  dismissed?: string[]
  trustedSenders?: string[]
  onDismiss?: (how: { messageId: string } | { sender: string }) => void
  muted?: boolean
  labels?: { name: string; color?: string }[]
  onLabel?: (path: string) => void
  folderOf?: (message: Summary) => string | undefined
  ai?: boolean
  translator?: Translatable
  untranslated?: string[]
  onUntranslated: (language: string) => void
  alwaysTranslated?: string[]
  onAlwaysTranslated?: (language: string) => void
  voice?: VoiceState
  control?: RefObject<ReaderControl | null>
  onLoaded: (summary: Summary, message: Message) => void
  onReply: (kind: ReplyKind, to?: Answering) => void
  onDraft?: (draft: Summary, send: boolean) => void
  sending?: (draft: Summary) => 'sending' | 'waiting' | 'sent' | undefined
  onDiscard?: (draft: Summary) => void
  quickLook?: QuickLook
  thumbnails?: boolean
  onSaveAll?: (summary: Summary) => void
  onFocused?: (summary: Summary) => void
  onPerson?: (person: Person) => void
  onPersonMenu?: (person: Person, at: { x: number; y: number }) => void
  onUnsubscribe?: () => void
  feedIcons?: ReadonlyMap<string, string | null | undefined>
  onFeed?: (feed: string) => void
  onOpenLink?: (url: string) => void
  onWriteTo?: (url: string, accountId: string, message: Message) => void
  onOpenAs?: (url: string, behind: boolean) => void
  opensBehind?: boolean
  onShowInvite?: (invite: Invite) => void
  onInvite?: (invite: Invite) => void
  onRemoveInvite?: (invite: Invite) => void
  onAnsweredInvite?: () => void
  cardsVersion?: number
  safetyVersion?: number
  onOpenMail?: (messageId: string) => void
  onShowEvent?: (event: Pick<BookedEvent, 'start' | 'id'>) => void
  onAddEvents?: (drafts: Partial<EventDraft>[]) => void
  onImportEvents?: (files: string[]) => void
  startAt?: string
  strip?: ReactNode
  onSuggested?: { make: (s: TaskSuggestion) => Promise<void>; edit: (s: TaskSuggestion) => void }
}

type Told = { by?: Person; unsubscribe: boolean }

const sameTold = (was: Told | undefined, now: Told) => was?.by?.address === now.by?.address && Boolean(was?.unsubscribe) === now.unsubscribe

const sentOn = (m: Summary, said: (date: string) => string) => (isQuoted(m) && m.quoted.date) || said(m.date)

const feedTitle = (m: Summary) =>t('Show {feed}', { feed: displayName(m.from) })

// Chromium selects past the end of a double-clicked heading, into the message below.
function keepSelectionIn(heading: HTMLElement) {
  const selection = getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null
  if (!range || (heading.contains(range.startContainer) && heading.contains(range.endContainer))) return
  range.selectNodeContents(heading.firstChild!)
}

function marksOf(m: Summary, focused: boolean, depth: number | undefined, lane: number | undefined) {
  return {
    'data-id': m.id,
    'data-focused': focused || undefined,
    'aria-current': focused || undefined,
    ...(depth && { 'data-depth': true, style: { '--depth': Math.min(depth, 4) } as CSSProperties }),
    ...(lane !== undefined && { 'data-lane': lane % 4, style: { '--lane': Math.min(lane, 3) } as CSSProperties }),
  }
}

export function Reader(props: Props) {
  const { thread, conversation, trashed = NO_TRASHED, isOwn, bodies, dismissed = [], trustedSenders = [], muted, labels = [], onLabel, folderOf, ai = false, translator = UNTRANSLATABLE, untranslated = [], onUntranslated, alwaysTranslated = [], onAlwaysTranslated, voice, control, onLoaded, onReply, onDraft, onDiscard, sending, onFocused, onPerson, onPersonMenu, onUnsubscribe, feedIcons, onFeed, onOpenLink, onOpenAs, opensBehind, safetyVersion, strip, onSuggested, startAt } = props
  const { open: openMenu, menu } = useContextMenu({ withKeys: true })
  const key = useKey()
  const [bodiesRead, setBodiesRead] = useState(0)
  const received = useMemo(() => (trashed.shown ? [...conversation, ...trashed.messages].sort(oldestFirst) : conversation), [conversation, trashed.shown, trashed.messages])
  const byTime = useMemo(() => withQuoted(received, bodies.ready, trashed.messages), [received, trashed.messages, bodiesRead])
  useEffect(() => {
    let on = true
    const waiting = answeringMissing(received).filter((m) => !bodies.ready(m))
    if (waiting.length) Promise.allSettled(waiting.map((m) => bodies.get(m))).then(() => on && setBodiesRead((n) => n + 1))
    return () => void (on = false)
  }, [received])
  const newest = conversation.at(-1)!
  const layout = useAppearance().conversation
  const { list, answers, depths, lanes } = useMemo(() => {
    const tree = layout === 'tree' ? asTree(byTime) : null
    return {
      list: tree ? tree.map((x) => x.message) : byTime,
      answers: answeredBy(byTime),
      depths: new Map(tree?.map((x) => [x.message.id, x.depth])),
      lanes: layout === 'lanes' ? lanesOf(byTime) : new Map<string, number>(),
    }
  }, [byTime, layout])
  const wasUnread = useRef(new Set<string>())
  for (const m of thread.messages) if (!m.seen) wasUnread.current.add(m.id)
  const isNew = (m: Summary) => wasUnread.current.has(m.id)
  const someRead = !list.every(isNew)
  const [toggled, setToggled] = useState(new Map<string, boolean>())
  const isOpen = (m: Summary) => toggled.get(m.id) ?? (isNew(m) || m.id === start.current || m === newest)
  const [focusId, setFocusId] = useState(() => startAt ?? (thread.messages.find((m) => !m.seen) ?? thread.latest).id)
  const start = useRef(focusId)
  const [picked, setPicked] = useState(false)
  const found = list.findIndex((m) => m.id === focusId)
  const focused = found >= 0 ? found : list.indexOf(newest)
  const root = useRef<HTMLDivElement>(null)
  const scroller = () => root.current?.parentElement
  const rowOf = (id: string) => root.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
  const below = useArrivals(thread, scroller, rowOf)
  const arrivedBelow = list.filter((m) => below.includes(m.id))
  const revealing = useRef<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const [translatedThread, setTranslatedThread] = useState<{ id: string; from?: string; off?: boolean } | null>(null)
  const translated = translatedThread?.id === thread.id && !translatedThread.off ? translatedThread : null
  const translate = (from?: string) => setTranslatedThread({ id: thread.id, from })
  const translatingOf = (m: Summary): Translating => ({
    shown: Boolean(translated) && !isOwn(m.from),
    onOriginal: () => setTranslatedThread({ id: thread.id, off: true }),
    onTranslate: translate,
    onAlways: onAlwaysTranslated && ((language) => (onAlwaysTranslated(language), translate(language))),
    ...translator,
    untranslated,
    onUntranslated,
  })
  const translateAsOpened = (summary: Summary, language?: string) => {
    if (isOwn(summary.from) || !foreign(language, translator) || !alwaysTranslated.some((one) => sameLanguage(one, language))) return
    setTranslatedThread((was) => (was?.id === thread.id ? was : { id: thread.id, from: language }))
  }
  const [told, setTold] = useState(new Map<string, Told>())
  const loaded: Props['onLoaded'] = (summary, message) => {
    if (isQuoted(summary)) return
    const now = { by: message.by, unsubscribe: message.unsubscribe !== 'none' }
    setTold((known) => (sameTold(known.get(summary.id), now) ? known : new Map(known).set(summary.id, now)))
    translateAsOpened(summary, message.language)
    onLoaded(summary, message)
  }
  const toggle = (m: Summary) => (setToggled((was) => new Map(was).set(m.id, !isOpen(m))), setFocusId(m.id), setPicked(true))

  function show(m: Summary) {
    setFocusId(m.id)
    setToggled((was) => new Map(was).set(m.id, true))
    revealing.current = m.id
  }

  function stepMessage(delta: number) {
    show(list[stepped(focused, delta, list.length)])
    setPicked(true)
  }

  const [unfolded, setUnfolded] = useState(new Set<string>())
  function toggleFields(m: Summary, fields: Field[]) {
    setUnfolded((was) => {
      const keys = fields.map((field) => `${m.id} ${field}`)
      const open = keys.some((k) => was.has(k))
      const next = new Set(was)
      for (const k of keys) open ? next.delete(k) : next.add(k)
      return next
    })
  }

  function toggleAll() {
    const all = list.every(isOpen)
    setToggled(new Map(list.map((m, i) => [m.id, !all || i === focused])))
  }

  const conversationBox = useRef<HTMLDivElement>(null)
  const find = useConversationFind(conversationBox, scroller, () => setToggled(new Map(list.map((m) => [m.id, true]))))

  if (control) control.current = {
    act(id) {
      const pane = scroller()
      if (id === 'next-message' || id === 'previous-message') stepMessage(id === 'next-message' ? 1 : -1)
      else if (id === 'open-all') toggleAll()
      else if (id === 'recipients' && list[focused]) toggleFields(list[focused], FIELDS)
      else if (id === 'files') return focusFirstFile(list[focused])
      else if (id === 'find') find.open()
      else if (id === 'close-find' && find.shown) find.close()
      else if (id === 'ai' && ai) setAsking((open) => !open)
      else if (id === 'ai-tasks' && ai && onSuggested) (setAsking(false), setSuggesting(true))
      else if (id === 'translate' && translator.translates()) translate()
      else if (isScroll(id) && pane) scrollBox(pane, id)
      else return false
      return true
    },
    focused: () => list[focused],
    show(id) {
      const m = list.find((m) => m.id === id)
      if (m) show(m)
    },
    answering: () => selectedPart() ?? (picked && !list[focused].draft ? { message: list[focused] } : undefined),
    printable: (one) => ({ messages: one ? list.slice(focused, focused + 1) : list.filter((m) => !m.draft) }),
  }

  function focusFirstFile(m: Summary | undefined) {
    const file = m && conversationBox.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(m.id)}"] :is(.file-card, .message-photo)`)
    file?.focus()
    return Boolean(file)
  }

  function selectedPart(): Answering | undefined {
    const active = document.activeElement
    const frame = active instanceof HTMLIFrameElement && root.current?.contains(active) ? active : null
    const selection = frame ? frame.contentWindow?.getSelection() : window.getSelection()
    const text = selection && !selection.isCollapsed ? selection.toString().trim() : ''
    const node = selection?.anchorNode
    const within = frame ?? (node instanceof Element ? node : node?.parentElement)
    const id = text ? within?.closest<HTMLElement>('section.reader-message[data-id]')?.dataset.id : undefined
    const message = id ? list.find((m) => m.id === id && !m.draft) : undefined
    return message && { message, part: text }
  }

  function replyTo(kind: ReplyKind, m: Summary) {
    const chosen = selectedPart()
    setFocusId(m.id)
    setPicked(true)
    onReply(kind, chosen?.message.id === m.id ? chosen : { message: m })
  }

  const focusedMessage = list[focused]
  useEffect(() => {
    if (focusedMessage) onFocused?.(focusedMessage)
  }, [focusedMessage?.id])

  useLayoutEffect(() => {
    const pane = scroller()
    if (pane) pane.scrollTop = 0
  }, [])

  const placed = useRef(false)
  useLayoutEffect(() => {
    if (!conversation || placed.current) return
    placed.current = true
    const pane = scroller()
    const message = rowOf(start.current)
    if (pane && message && message.getBoundingClientRect().top - pane.getBoundingClientRect().top > pane.clientHeight / 2) message.scrollIntoView({ block: 'start' })
  }, [conversation])

  useEffect(() => {
    const id = revealing.current
    if (!id) return
    revealing.current = null
    rowOf(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [focusId, toggled])

  const answered = (picked && !focusedMessage?.draft && focusedMessage) || newestFromOthers(conversation, isOwn) || newest
  const onServer = list.filter((m) => !m.draft && !isQuoted(m))
  const others = fromOthers(list, isOwn)
  const heading = useTranslated({ accountId: thread.latest.accountId, texts: translated ? [thread.subject, ...others.map((m) => m.snippet)] : null, from: translated?.from, by: translator.by })
  const snippetOf = (m: Summary) => (others.includes(m) ? heading.translations?.[others.indexOf(m) + 1] : undefined) ?? m.snippet
  const subject = heading.translations?.[0] || thread.subject
  const sender = (m: Summary, small?: boolean) => <SenderAvatar person={m.from} feed={m.feed} icon={m.feed && feedIcons?.get(m.feed)} small={small} />
  const showSender = (m: Summary) => (m.feed ? onFeed && (() => onFeed(m.feed!)) : onPerson && !isOwn(m.from) ? () => onPerson(m.from) : undefined)
  const quotedWhy = (m: QuotedSummary) =>
    isOwn(m.from) || [...m.to, ...m.quoted.cc].some(isOwn) ? t('Sent to or by you, but no longer in your mailbox.') : t('Sent before you were on the conversation.')
  const heard = (m: Summary) => t('From {name}, {date}', { name: senderName(m.from, isOwn), date: describe(new Date(m.date), new Date(), { inSentence: true }) })

  return (
    <div className="reader" ref={root}>
      <article className="reader-page">
        <h1 onDoubleClick={(e) => keepSelectionIn(e.currentTarget)}>
          {thread.latest.link ? (
            <a className="title-link" {...pageLink(thread.latest.link, key('browser'), onOpenLink, (e) => openMenu(e, linkCommands(thread.latest.link!, onOpenLink, onOpenAs, opensBehind)))}>
              {subjectOf(subject)}
            </a>
          ) : (
            heading.translations?.[0] ? <span title={thread.subject}>{subject}</span> : subjectOf(subject)
          )}
          {muted && <span className="tag">{t('Muted')}</span>}
          {labels.map((l) => (
            <Label key={l.name} {...l} onClick={onLabel && (() => onLabel(l.name))} />
          ))}
        </h1>
        {strip}
        {asking && (
          <ConversationAsk
            items={onServer}
            subject={thread.subject}
            onTasks={onSuggested && (() => (setAsking(false), setSuggesting(true)))}
            onClose={() => setAsking(false)}
            voice={voice}
          />
        )}
        {suggesting && onSuggested && (
          <SuggestedTasks items={onServer} subject={thread.subject} onMake={onSuggested.make} onEdit={onSuggested.edit} onClose={() => setSuggesting(false)} />
        )}
        {find.shown && (
          <FindBar
            className="reader-find"
            field={find.field}
            placeholder={t('Find in the conversation')}
            query={find.query}
            matchCase={find.matchCase}
            count={find.count}
            at={find.at}
            onQuery={(query) => find.look({ query })}
            onMatchCase={(matchCase) => find.look({ matchCase })}
            onGo={find.go}
            onClose={find.close}
          />
        )}
        {trashed.messages.length > 0 && (
          <button className="reader-trashed" aria-expanded={trashed.shown} onClick={trashed.toggle}>
            <Trash2 size={13} aria-hidden />
            <span>
              {tn(trashed.messages.length, '{n} message in Trash', '{n} messages in Trash')} · <span className="reader-trashed-toggle">{trashed.shown ? t('Hide') : t('Show')}</span>
            </span>
          </button>
        )}
        <div className="conversation" ref={conversationBox}>
          {list.map((m, i) => {
            const marks = marksOf(m, list.length > 1 && i === focused, depths.get(m.id), lanes.get(m.id))
            const repliedTo = answers.get(m.id)
            const jump = layout === 'time' && i > 0 && repliedTo && repliedTo !== list[i - 1] && (
              <button className="in-reply-to" onClick={() => show(repliedTo)}>
                <CornerDownRight size={13} aria-hidden />
                <span className="to">{t('to {name}', { name: recipientName(repliedTo.from, isOwn) })}</span>
                <span className="snippet" title="">{repliedTo.snippet}</span>
              </button>
            )
            const folder = !m.draft && !isQuoted(m) && folderOf?.(m)
            const folderTag = folder && <span className="tag">{folder}</span>
            const newTag = someRead && isNew(m) && <span className="tag reader-new-tag">{t('New')}</span>
            const going = m.draft ? sending?.(m) : undefined
            const tag = going === 'waiting' ? t('Not sent yet') : going ? t('Sending…') : t('Draft')
            const quoteTag = isQuoted(m) && (
              <span className="quoted-tag" title={`${quotedWhy(m)} ${isOwn(m.quoted.in.from) ? t('Read from your reply.') : t('Read from {name}’s reply.', { name: displayName(m.quoted.in.from) })}`}>
                <Quote size={12} aria-hidden />
                {t('Quoted')}
              </span>
            )
            return (
              <Fragment key={m.id}>
                {jump}
                {isOpen(m) ? (
                  <section className={m.draft ? `reader-message is-draft${going ? ' is-sending' : ''}` : isQuoted(m) ? 'reader-message is-quoted' : 'reader-message'} aria-label={heard(m)} {...marks}>
                    <MessageHead
                      m={m}
                      isOwn={isOwn}
                      avatar={sender(m)}
                      onSender={showSender(m)}
                      told={told.get(m.id)}
                      tag={m.draft ? tag : null}
                      quoteTag={quoteTag}
                      newTag={newTag}
                      folderTag={folderTag}
                      onToggle={list.length > 1 ? () => toggle(m) : undefined}
                      unfolded={(field) => unfolded.has(`${m.id} ${field}`)}
                      onToggleField={(field) => toggleFields(m, [field])}
                      onReply={m.draft || isFeed(thread) ? undefined : (kind) => replyTo(kind, m)}
                      bodies={bodies}
                      safetyVersion={safetyVersion}
                      onPerson={onPerson}
                      onPersonMenu={onPersonMenu}
                      onUnsubscribe={onUnsubscribe}
                    />
                    <MessageBody
                      {...props}
                      summary={m}
                      earlier={list.slice(0, i)}
                      dismissed={dismissed}
                      trustedSenders={trustedSenders}
                      translating={translatingOf(m)}
                      onShown={find.frameReady}
                      onLoaded={loaded}
                    />
                    {m.draft && !going && onDraft && (
                      <div className="draft-actions">
                        <button className="primary" onClick={() => onDraft(m, false)}>
                          <Pencil size={14} /> {t('Edit draft')}
                        </button>
                        <button onClick={() => onDraft(m, true)}>
                          <Send size={14} /> {t('Send')}
                        </button>
                        {onDiscard && (
                          <button className="draft-delete" onClick={() => onDiscard(m)}>
                            <Trash2 size={14} /> {t('Delete draft')}
                          </button>
                        )}
                      </div>
                    )}
                  </section>
                ) : (
                  <FoldedMessage m={m} isOwn={isOwn} avatar={sender(m, true)} quoteTag={quoteTag} newTag={newTag} folderTag={folderTag} snippet={m.draft ? tag : snippetOf(m)} marks={marks} onOpen={() => toggle(m)} />
                )}
              </Fragment>
            )
          })}
        </div>
        <div className="visually-hidden announce" aria-live="polite" aria-atomic="true">
          {list.length > 1 && focusedMessage ? t('Message {n} of {count}, {who}', { n: focused + 1, count: list.length, who: heard(focusedMessage) }) : ''}
        </div>
        {!isFeed(thread) && (
          <button className="reply-hint" onClick={() => (picked && answered === focusedMessage ? onReply('reply', { message: answered }) : onReply('reply'))}>
            {t('Reply to {name} …', { name: isOwn(answered.from) ? displayName(answered.to[0] ?? {}) : displayName(answered.from) })} {key('reply') && <kbd>{key('reply')}</kbd>}
          </button>
        )}
      </article>
      {arrivedBelow.length > 0 && (
        <div className="reader-arrivals" role="status">
          <button onClick={() => show(arrivedBelow[0])}>
            <ArrowDown size={14} aria-hidden />
            {tn(arrivedBelow.length, '{n} new message', '{n} new messages')}
          </button>
        </div>
      )}
      {menu}
    </div>
  )
}

type MessageHeadProps = {
  m: Summary
  isOwn: (p: Person) => boolean
  avatar: ReactNode
  onSender?: () => void
  told?: Told
  tag: string | null
  quoteTag: ReactNode
  newTag: ReactNode
  folderTag: ReactNode
  onToggle?: () => void
  unfolded: (field: Field) => boolean
  onToggleField: (field: Field) => void
  onReply?: (kind: ReplyKind) => void
} & Pick<Props, 'bodies' | 'safetyVersion' | 'onPerson' | 'onPersonMenu' | 'onUnsubscribe'>

function MessageHead({ m, isOwn, avatar, onSender, told, tag, quoteTag, newTag, folderTag, onToggle, unfolded, onToggleField, onReply, bodies, safetyVersion, onPerson, onPersonMenu, onUnsubscribe }: MessageHeadProps) {
  const key = useKey()
  const by = told?.by
  return (
    <div
      className="meta"
      onClick={onToggle}
      data-toggles={onToggle ? true : undefined}
      onContextMenu={
        onPersonMenu &&
        ((e) => {
          if (!(e.target as HTMLElement).closest('.avatar-button, strong')) return
          e.preventDefault()
          onPersonMenu(m.from, { x: e.clientX, y: e.clientY })
        })
      }
    >
      {onSender ? (
        <button
          className="avatar-button"
          title={m.feed ? feedTitle(m) : titled(t('About {name}', { name: displayName(m.from) }), key('person-panel'))}
          onClick={(e) => (e.stopPropagation(), onSender())}
        >
          {avatar}
        </button>
      ) : (
        avatar
      )}
      <div className="reader-who">
        <div className="reader-who-line">
          <span className="reader-who-said">
            <Named person={m.from} onPerson={onSender} title={m.feed && feedTitle(m)} onMenu={onPersonMenu}>
              <strong>{senderName(m.from, isOwn)}</strong>
            </Named>{' '}
            <span className="muted">{isFeed(m) && m.from.address ? shownHost(m.from.address) : m.from.address}</span>
            <SignedMark summary={m} bodies={bodies} version={safetyVersion} />
            {by && (
              <span className="muted by">
                {tx('by {name}', {
                  name: (
                    <Named key="by" person={by} onPerson={isOwn(by) ? undefined : onPerson} onMenu={onPersonMenu}>
                      {isOwn(by) ? t('you') : displayName(by)}
                    </Named>
                  ),
                })}
              </span>
            )}
          </span>
          {onUnsubscribe && told?.unsubscribe && (
            <button className="link unsubscribe" title={titled(t('Unsubscribe'), key('unsubscribe'))} onClick={(e) => (e.stopPropagation(), onUnsubscribe())}>
              {t('Unsubscribe')}
            </button>
          )}
          {tag && <span className="draft-tag">{tag}</span>}
          {quoteTag}
          {newTag}
        </div>
        {!isFeed(m) && <Recipients summary={m} bodies={bodies} version={safetyVersion} unfolded={unfolded} onToggle={onToggleField} onPerson={onPerson} onPersonMenu={onPersonMenu} isOwn={isOwn} />}
      </div>
      {folderTag}
      <time className="muted small">{sentOn(m, (date) => describe(new Date(date)))}</time>
      {onReply && (
        <span className="message-actions" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()}>
          <Action className="small" icon={<Reply size={15} />} label={t('Reply to this message')} keys={key('reply')} onClick={() => onReply('reply')} />
          <Action className="small" icon={<ReplyAll size={15} />} label={t('Reply all to this message')} keys={key('reply-all')} onClick={() => onReply('all')} />
          <Action className="small" icon={<Forward size={15} />} label={t('Forward this message')} keys={key('forward')} onClick={() => onReply('forward')} />
        </span>
      )}
    </div>
  )
}

function FoldedMessage({ m, isOwn, avatar, quoteTag, newTag, folderTag, snippet, marks, onOpen }: { m: Summary; isOwn: (p: Person) => boolean; avatar: ReactNode; quoteTag: ReactNode; newTag: ReactNode; folderTag: ReactNode; snippet: ReactNode; marks: ReturnType<typeof marksOf>; onOpen: () => void }) {
  return (
    <button className={isQuoted(m) ? 'reader-message folded is-quoted' : 'reader-message folded'} aria-expanded={false} onClick={onOpen} {...marks}>
      {avatar}
      <strong>{senderName(m.from, isOwn)}</strong>
      {quoteTag}
      {newTag}
      <span className="snippet" title="">{snippet}</span>
      {!!m.files?.length && <FileCount n={m.files.length} />}
      {folderTag}
      <time className="muted small" title={sentOn(m, fullDate)}>{sentOn(m, shortDate)}</time>
    </button>
  )
}

export function SignedMark({ summary, bodies, version }: { summary: Summary; bodies: Bodies; version?: Props['safetyVersion'] }) {
  const [signed, setSigned] = useState(() => bodies.ready(summary)?.security?.signed)
  useAsked(() => bodies.get(summary), [summary.id, version], (m) => setSigned(m.security?.signed))
  if (!signed?.ok) return null
  const who = [signed.name, signed.address].filter(Boolean).join(' · ')
  const label = t('Signed by {name}', { name: who })
  return (
    <span className="signed-mark" role="img" title={label} aria-label={label}>
      <ShieldCheck size={13} />
    </span>
  )
}
