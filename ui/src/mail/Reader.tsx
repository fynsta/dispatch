import { ArrowUpRight, CaseSensitive, ChevronDown, ChevronUp, CornerDownRight, Download, Ellipsis, Eye, FileLock, Forward, Globe, ImageOff, Lock, Moon, Paperclip, Pencil, Reply, ReplyAll, Send, ShieldAlert, ShieldCheck, Sun, TextSearch, Trash2, X } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as KeyEvent, type ReactNode, type RefObject } from 'react'
import { attachmentUrl, displayName, FEEDS, pictureUrl, type Account, type Invite, type Message, type Person, type Security, type Summary, type VoiceState } from '../api'
import { ConversationAsk, SuggestedTasks, Translation, type Suggestion } from '../settings/Ai'
import { useAppearance, useDarkScheme } from './appearance'
import { answeredBy, asTree, lanesOf } from './branches'
import type { Bodies } from './bodies'
import { ContextMenu } from '../components/ContextMenu'
import { darken } from './dark'
import type { Command } from '../components/Palette'
import type { ReplyKind } from '../compose/drafts'
import type { Answering } from '../app/useCompose'
import { BounceCard } from './Bounce'
import { ReceiptAsk, ReceiptCard } from './Receipt'
import { MessageInvite } from '../calendar/Invite'
import { Label, shortDate } from './MessageList'
import type { Thread } from './threads'
import { locale, t, tn, tx } from '../i18n'
import { findIn, mark, reveal, unmark, type PageMatch } from './findInPage'
import { shown as shownKey, titled, useKey } from '../keys'
import { trimQuote, trimTextQuote } from './quotes'
import { imagesOff, trackersBy, trackersIn, withoutTrackers } from './images'

/**
 * What the app asks of the reader: to take the keys it knows, which message they are on, and what to print: the
 * conversation's messages, every one, folded or not, but drafts, or just the one they are on, and whether each one's
 * images show.
 */
export type ReaderControl = {
  /** Runs one of the shortcuts for reading, by its ID (see keys.ts); returns whether it was one. */
  act: (id: string) => boolean
  focused: () => Summary | undefined
  /**
   * The message R, A and F answer, if not the newest: the one text is chosen in, with that text to quote alone, or else
   * the one N, P or a click went to.
   */
  answering: () => Answering | undefined
  printable: (one?: boolean) => { messages: Summary[]; images: (summary: Summary, message: Message) => boolean }
}

/** A conversation to read; what can be done to it is in the app's toolbar. */
type Props = {
  thread: Thread
  /** The whole conversation, oldest first, once it has been looked up; until then the thread's own messages. */
  conversation: Summary[] | null
  account?: Account
  /** The account's addresses besides its own that are the user's too, as it sends as them (Send as, Gmail's send-as). */
  aliases?: string[]
  /** Where message bodies come from, at once for those fetched ahead. */
  bodies: Bodies
  imagesFrom: string[]
  /** Messages whose warning notes were dismissed; listed links still ask before opening. */
  dismissed?: string[]
  /** Senders trusted from a warning, whose mail shows only `whenTrusted` of its warnings. */
  trustedSenders?: string[]
  /** A message's warning dismissed for good: for it alone, or for all its sender's mail. */
  onDismiss?: (how: { messageId: string } | { sender: string }) => void
  muted?: boolean
  /** On Gmail, the labels the conversation has, each with its color if it has one. */
  labels?: { name: string; color?: string }[]
  /** A label clicked, to show its list. */
  onLabel?: (path: string) => void
  /** Whether ⌘J asks AI about the conversation: Settings → AI has it on and ready. */
  ai?: boolean
  /** Whether ⌘K → Translate this message translates the one read, as AI is ready, feeds' items too. */
  translate?: boolean
  /** Dictation, for ⌘D in the line that asks about the conversation. */
  voice?: VoiceState
  control?: RefObject<ReaderControl | null>
  onLoaded: (summary: Summary, message: Message) => void
  onTrust: (address: string) => void
  /** A reply or forward: of the newest message, or of `to`, one chosen in the conversation. */
  onReply: (kind: ReplyKind, to?: Answering) => void
  /** A draft in the conversation: Edit opens it in the composer, Send sends it as it is. */
  onDraft?: (draft: Summary, send: boolean) => void
  /** Whether a draft in the conversation is on its way out: sending, while Undo can call it back, or waiting for its server. */
  sending?: (draft: Summary) => 'sending' | 'waiting' | 'sent' | undefined
  /** A draft in the conversation deleted, for good rather than to Trash. */
  onDiscard?: (draft: Summary) => void
  /** Shows an attachment in Quick Look, where the Mac app offers it. */
  onQuickLook?: (summary: Summary, index: number) => void
  /** Save all clicked under a message with more than one attachment, to save them all in one folder. */
  onSaveAll?: (summary: Summary) => void
  /** Hears which message N and P are on, whose people the person panel shows. */
  onFocused?: (summary: Summary) => void
  /** Someone's picture clicked, to show them in the person panel. */
  onPerson?: (person: Person) => void
  /** Someone's picture or name right-clicked: what can be done with them, at the pointer. */
  onPersonMenu?: (person: Person, at: { x: number; y: number }) => void
  /** Unsubscribe clicked beside a sender whose message came through a list. */
  onUnsubscribe?: () => void
  /** A feed's item's page to open, as ⇧O does; without it, the link opens as any other. */
  onOpenLink?: (url: string) => void
  /**
   * A link to open in the browser behind Dispatch or in front, from its right-click menu, where the browser can be kept
   * behind; the menu offers the way a click doesn't, which `opensBehind` says.
   */
  onOpenAs?: (url: string, behind: boolean) => void
  /** Whether a click opens a page behind Dispatch (Settings → Feeds). */
  opensBehind?: boolean
  /** An invitation's title clicked, to show its day in the calendar; without it, the title is only text. */
  onShowInvite?: (invite: Invite) => void
  /** Remove from calendar clicked on a called-off invitation whose event is still there. */
  onRemoveInvite?: (invite: Invite) => void
  /** Changes as the calendars do, for an invitation to see whether its event is still there. */
  calendarVersion?: number
  safetyVersion?: number
  /** Find message clicked on mail that came back: the message it was, by its Message-ID, among all mail. */
  onFindMail?: (messageId: string) => void
  /** Show in calendar clicked on mail that came back: the event whose invitation it was. */
  onShowEvent?: (start: string, id: string) => void
  /** The message to open at, as one listed below the conversation's row was clicked; else the first unread, or the newest. */
  startAt?: string
  /** What shows under the subject, such as the task made from the conversation. */
  strip?: ReactNode
  /** Making a task the AI suggested from the conversation, at once or in the line that makes one first; ⌘J offers it. */
  onSuggested?: { make: (s: Suggestion) => Promise<void>; edit: (s: Suggestion) => void }
}

export function Reader({ thread, conversation, account, aliases = [], bodies, imagesFrom, dismissed = [], trustedSenders = [], onDismiss, muted, labels = [], onLabel, ai = false, translate = false, voice, control, onLoaded, onTrust, onReply, onDraft, onDiscard, sending, onQuickLook, onSaveAll, onFocused, onPerson, onPersonMenu, onUnsubscribe, onOpenLink, onOpenAs, opensBehind, onFindMail, onShowEvent, onShowInvite, onRemoveInvite, calendarVersion, safetyVersion, strip, onSuggested, startAt }: Props) {
  // The right-click menu of the item's title, a link to its page.
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  const key = useKey()
  const byTime = conversation ?? thread.messages
  const newest = byTime.at(-1)!
  // Settings → Appearance lays the messages out by time, as a tree, or by time in lanes; N and P go in the order shown.
  const layout = useAppearance().conversation ?? 'time'
  const { list, answers, depths, lanes } = useMemo(() => {
    const tree = layout === 'tree' ? asTree(byTime) : null
    return {
      list: tree ? tree.map((x) => x.message) : byTime,
      answers: answeredBy(byTime),
      depths: new Map(tree?.map((x) => [x.message.id, x.depth])),
      lanes: layout === 'lanes' ? lanesOf(byTime) : new Map<string, number>(),
    }
  }, [byTime, layout])
  // Unread messages and the newest one start open; the others show as a line each, opened by a click.
  const unread = useRef(new Set(thread.messages.filter((m) => !m.seen).map((m) => m.id)))
  const [toggled, setToggled] = useState(new Map<string, boolean>())
  const isOpen = (m: Summary) => toggled.get(m.id) ?? (unread.current.has(m.id) || m.id === start.current || m === newest)
  // N and P go from message to message, starting at the first unread one, or else the newest.
  // Where the conversation is opened from, a message of the folder it was clicked in, stays the one they are on, even when
  // an answer came after it.
  const [focusId, setFocusId] = useState(() => startAt ?? (thread.messages.find((m) => !m.seen) ?? thread.latest).id)
  const start = useRef(focusId)
  // Whether N, P or a click went to a message, which R then answers rather than the newest.
  const [picked, setPicked] = useState(false)
  const found = list.findIndex((m) => m.id === focusId)
  const focused = found >= 0 ? found : list.indexOf(newest)
  const root = useRef<HTMLDivElement>(null)
  const scrollTo = useRef<string | null>(null)
  // Messages whose images Show showed, for now.
  const [imagesShown, setImagesShown] = useState(new Set<string>())
  // ⌘J: what AI says about the conversation, at its top.
  const [asking, setAsking] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  // Messages shown translated, in place of their own text, until Show original.
  const [translated, setTranslated] = useState(new Set<string>())
  // Messages that came through a list, which offer to unsubscribe beside their sender once loaded, as Gmail does.
  const [listed, setListed] = useState(new Set<string>())
  // The names of the mailing lists messages came through, by message, said after their sender.
  const [lists, setLists] = useState(new Map<string, string>())
  // Who sent messages on behalf of whom they are from, by message, said after their sender: who in a team answered.
  const [byWhom, setByWhom] = useState(new Map<string, Person>())
  const loaded: Props['onLoaded'] = (summary, message) => {
    const by = message.by
    if (by) setByWhom((known) => (known.get(summary.id)?.address === by.address ? known : new Map(known).set(summary.id, by)))
    if (message.unsubscribe) setListed((ids) => (ids.has(summary.id) ? ids : new Set(ids).add(summary.id)))
    const list = message.list
    if (list) setLists((names) => (names.get(summary.id) === list.name ? names : new Map(names).set(summary.id, list.name)))
    onLoaded(summary, message)
  }
  const toggle = (m: Summary) => (setToggled((was) => new Map(was).set(m.id, !isOpen(m))), setFocusId(m.id), setPicked(true))

  /** Goes to a message, open, as the line saying what one answers does. */
  function show(m: Summary) {
    setFocusId(m.id)
    setToggled((was) => new Map(was).set(m.id, true))
    scrollTo.current = m.id
  }

  function go(delta: number) {
    const next = list[Math.max(0, Math.min(list.length - 1, focused + delta))]
    setFocusId(next.id)
    setPicked(true)
    setToggled((was) => new Map(was).set(next.id, true))
    scrollTo.current = next.id
  }

  /** O: opens every message, or with all of them open folds all but the one N and P are on. */
  function openAll() {
    const all = list.every(isOpen)
    setToggled(new Map(list.map((m, i) => [m.id, !all || i === focused])))
  }

  // ⌘F: find in the conversation, in every message: those folded open as soon as something is looked for. What was looked
  // for stays for the next time it opens.
  const [finding, setFinding] = useState({ open: false, query: '', matchCase: false })
  const [matches, setMatches] = useState<PageMatch[]>([])
  const [match, setMatch] = useState(-1)
  // Counted up as what shows changes, a message loading or opening, for find to look again.
  const [changed, setChanged] = useState(0)
  const [asked, setAsked] = useState(0)
  const conversationBox = useRef<HTMLDivElement>(null)
  const findField = useRef<HTMLInputElement>(null)
  const looked = useRef('')

  function openFind() {
    setFinding((f) => ({ ...f, open: true }))
    if (finding.query) setToggled(new Map(list.map((m) => [m.id, true])))
    setAsked((n) => n + 1)
  }

  function look(change: Partial<typeof finding>) {
    const next = { ...finding, ...change }
    setFinding(next)
    if (next.query) setToggled(new Map(list.map((m) => [m.id, true])))
  }

  /** ↵ and ⌘G go to the next match, ⇧↵ and ⇧⌘G to the one before, round again at the ends. */
  function goFind(step: 1 | -1) {
    if (matches.length) setMatch((match + step + matches.length) % matches.length)
  }

  function closeFind() {
    setFinding((f) => ({ ...f, open: false }))
    setMatches([])
    setMatch(-1)
  }

  function onFindKey(e: KeyEvent<HTMLInputElement>) {
    const command = e.metaKey || e.ctrlKey
    const letter = e.code?.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase()
    if (e.key === 'Enter' && !command) goFind(e.shiftKey ? -1 : 1)
    else if (command && letter === 'g') goFind(e.shiftKey ? -1 : 1)
    else if (command && letter === 'f') e.currentTarget.select()
    else if (e.key === 'Escape') closeFind()
    // The app's other keys still work from here.
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  useEffect(() => {
    if (finding.open) (findField.current?.focus(), findField.current?.select())
  }, [asked])

  // Looks again as what is looked for changes, and as what shows does: from the first match for something new, else from
  // the one gone to.
  useEffect(() => {
    const where = conversationBox.current
    if (!finding.open || !where) return
    const found = findIn(where, finding.query, finding.matchCase)
    const what = `${finding.matchCase} ${finding.query}`
    setMatches(found)
    setMatch((at) => (!found.length ? -1 : looked.current !== what ? 0 : Math.min(Math.max(at, 0), found.length - 1)))
    looked.current = what
  }, [finding, changed])

  // What shows changes as messages load and open; the frames say when their mail is in.
  useEffect(() => {
    const where = conversationBox.current
    if (!finding.open || !where) return
    let soon: ReturnType<typeof setTimeout> | undefined
    const again = () => (clearTimeout(soon), (soon = setTimeout(() => setChanged((n) => n + 1), 60)))
    const observer = new MutationObserver(again)
    observer.observe(where, { childList: true, subtree: true, characterData: true })
    return () => (observer.disconnect(), clearTimeout(soon))
  }, [finding.open])

  useEffect(() => {
    const where = conversationBox.current
    if (!where || !finding.open) return
    mark(where, matches, match)
    return () => unmark(where)
  }, [finding.open, matches, match])

  // The match gone to scrolls into sight, once each time it is gone to.
  useEffect(() => {
    const scroller = root.current?.parentElement
    if (finding.open && matches[match] && scroller) reveal(matches[match], scroller)
  }, [match, finding.query, finding.matchCase, matches.length > 0])

  if (control) control.current = {
    act(id) {
      if (id === 'next-message' || id === 'previous-message') go(id === 'next-message' ? 1 : -1)
      else if (id === 'open-all') openAll()
      else if (id === 'find') openFind()
      // Esc closes find first, before it leaves the conversation.
      else if (id === 'close-find' && finding.open) closeFind()
      else if (id === 'ai' && ai) setAsking((open) => !open)
      else if (id === 'ai-tasks' && ai && onSuggested) (setAsking(false), setSuggesting(true))
      else if (id === 'translate' && translate && list[focused]) {
        const m = list[focused]
        setTranslated((ids) => new Set(ids).add(m.id))
        setToggled((was) => new Map(was).set(m.id, true))
        scrollTo.current = m.id
      }
      // Space pages through the conversation, ⇧Space back.
      else if (id === 'page-down' || id === 'page-up') root.current?.parentElement?.scrollBy({ top: (id === 'page-up' ? -0.85 : 0.85) * root.current.parentElement.clientHeight, behavior: 'smooth' })
      else return false
      return true
    },
    focused: () => list[focused],
    answering: () => chosenText() ?? (picked && !list[focused].draft ? { message: list[focused] } : undefined),
    printable: (one) => ({
      messages: one ? list.slice(focused, focused + 1) : list.filter((m) => !m.draft),
      images: (summary, message) => imagesOn(summary, message, imagesFrom, imagesShown),
    }),
  }

  /**
   * The text chosen in a message, and the message: in a message's frame, which has the focus while its text is chosen, or
   * in the page, for plain text.
   */
  function chosenText(): Answering | undefined {
    const active = document.activeElement
    const frame = active instanceof HTMLIFrameElement && root.current?.contains(active) ? active : null
    const selection = frame ? frame.contentWindow?.getSelection() : window.getSelection()
    const text = selection && !selection.isCollapsed ? selection.toString().trim() : ''
    const node = selection?.anchorNode
    const within = frame ?? (node instanceof Element ? node : node?.parentElement)
    const id = text ? within?.closest<HTMLElement>('section.message[data-id]')?.dataset.id : undefined
    const message = id ? list.find((m) => m.id === id && !m.draft) : undefined
    return message && { message, part: text }
  }

  /** A reply or forward of one message, quoting the text chosen in it, if there is some. */
  function replyTo(kind: ReplyKind, m: Summary) {
    const chosen = chosenText()
    setFocusId(m.id)
    setPicked(true)
    onReply(kind, chosen?.message.id === m.id ? chosen : { message: m })
  }

  const focusedMessage = list[focused]
  useEffect(() => {
    if (focusedMessage) onFocused?.(focusedMessage)
  }, [focusedMessage?.id])

  // Once the whole conversation is there, with answers after the message it was opened from, it shows that one first.
  useEffect(() => {
    if (conversation && newest.id !== start.current) root.current?.querySelector(`[data-id="${CSS.escape(start.current)}"]`)?.scrollIntoView({ block: 'start' })
  }, [conversation])

  useEffect(() => {
    const id = scrollTo.current
    if (!id) return
    scrollTo.current = null
    root.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [focusId, toggled])

  // The user, at the account's address or one it sends as: no guest of an invitation to it, and "Me" in the conversation.
  const own = (p: Person) => {
    const address = p.address?.toLowerCase()
    return Boolean(address) && (address === account?.email.toLowerCase() || aliases.some((a) => a.toLowerCase() === address))
  }
  const answered = (picked && !focusedMessage?.draft && focusedMessage) || byTime.findLast((m) => !m.draft && !own(m.from)) || newest
  // A message for a screen reader: who wrote it and when.
  const heard = (m: Summary) => t('From {name}, {date}', { name: own(m.from) ? t('Me') : displayName(m.from), date: new Date(m.date).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) })

  return (
    <div className="reader" ref={root}>
      <article className="page">
        <h1>
          {/* A feed's item's title links to its page, as in a feed reader. */}
          {thread.latest.link ? (
            <a
              className="title-link"
              href={thread.latest.link}
              target="_blank"
              rel="noopener noreferrer"
              title={titled(t('Open in the browser'), key('browser'))}
              onClick={(e) => onOpenLink && (e.preventDefault(), onOpenLink(thread.latest.link!))}
              onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, items: linkCommands(thread.latest.link!, onOpenLink, onOpenAs, opensBehind) }))}
            >
              {thread.subject || t('(no subject)')}
            </a>
          ) : (
            thread.subject || t('(no subject)')
          )}
          {muted && <span className="tag">{t('Muted')}</span>}
          {labels.map((l) => (
            <Label key={l.name} {...l} onClick={onLabel && (() => onLabel(l.name))} />
          ))}
        </h1>
        {strip}
        {asking && (
          <ConversationAsk
            items={list.filter((m) => !m.draft)}
            subject={thread.subject}
            onTasks={onSuggested && (() => (setAsking(false), setSuggesting(true)))}
            onClose={() => setAsking(false)}
            voice={voice}
          />
        )}
        {suggesting && onSuggested && (
          <SuggestedTasks items={list.filter((m) => !m.draft)} subject={thread.subject} onMake={onSuggested.make} onEdit={onSuggested.edit} onClose={() => setSuggesting(false)} />
        )}
        {finding.open && (
          <div className="find-bar reader-find" role="search" aria-label={t('Find')}>
            <TextSearch size={15} />
            <input ref={findField} value={finding.query} onChange={(e) => look({ query: e.target.value })} onKeyDown={onFindKey} placeholder={t('Find in the conversation')} aria-label={t('Find')} spellCheck={false} />
            <span className="muted small nowrap" aria-live="polite">
              {finding.query && (matches.length ? t('{n} of {count}', { n: match + 1, count: matches.length }) : t('Not found'))}
            </span>
            <span className="find-actions">
              <button className="icon small" aria-pressed={finding.matchCase} aria-label={t('Match case')} title={t('Match case')} onMouseDown={(e) => e.preventDefault()} onClick={() => look({ matchCase: !finding.matchCase })}>
                <CaseSensitive size={15} />
              </button>
              <button className="icon small" aria-label={t('Previous match')} title={`${t('Previous match')}  ${shownKey('⌘⇧G')}`} disabled={!matches.length} onMouseDown={(e) => e.preventDefault()} onClick={() => goFind(-1)}>
                <ChevronUp size={15} />
              </button>
              <button className="icon small" aria-label={t('Next match')} title={`${t('Next match')}  ${shownKey('⌘G')}`} disabled={!matches.length} onMouseDown={(e) => e.preventDefault()} onClick={() => goFind(1)}>
                <ChevronDown size={15} />
              </button>
              <button className="icon small" aria-label={t('Close')} title={`${t('Close')}  Esc`} onClick={closeFind}>
                <X size={14} />
              </button>
            </span>
          </div>
        )}
        <div className="conversation" ref={conversationBox}>
          {list.map((m, i) => {
            // The marker for N and P shows where there is more than one message to go between.
            const marks = {
              'data-id': m.id,
              'data-focused': (list.length > 1 && i === focused) || undefined,
              'aria-current': (list.length > 1 && i === focused) || undefined,
              // How deep in the tree, or which lane, it is in.
              ...(depths.get(m.id) && { 'data-depth': true, style: { '--depth': Math.min(depths.get(m.id)!, 4) } as CSSProperties }),
              ...(lanes.has(m.id) && { 'data-lane': lanes.get(m.id)! % 4, style: { '--lane': Math.min(lanes.get(m.id)!, 3) } as CSSProperties }),
            }
            // By time, a message that answers another than the one before it says which, and goes to it on a click.
            const answered = answers.get(m.id)
            const jump = layout === 'time' && i > 0 && answered && answered !== list[i - 1] && (
              <button className="in-reply-to" onClick={() => show(answered)}>
                <CornerDownRight size={13} aria-hidden />
                <span className="to">{t('to {name}', { name: own(answered.from) ? t('me') : displayName(answered.from) })}</span>
                <span className="snippet">{answered.snippet}</span>
              </button>
            )
            const going = m.draft ? sending?.(m) : undefined
            const tag = going === 'waiting' ? t('Not sent yet') : going ? t('Sending…') : t('Draft')
            return (
              <Fragment key={m.id}>
                {jump}
                {isOpen(m) ? (
                  <section className={m.draft ? `message is-draft${going ? ' is-sending' : ''}` : 'message'} aria-label={heard(m)} {...marks}>
                    <div
                      className="meta"
                      onClick={list.length > 1 ? () => toggle(m) : undefined}
                      data-toggles={list.length > 1 || undefined}
                      onContextMenu={
                        onPersonMenu &&
                        ((e) => {
                          if (!(e.target as HTMLElement).closest('.avatar-button, strong')) return
                          e.preventDefault()
                          onPersonMenu(m.from, { x: e.clientX, y: e.clientY })
                        })
                      }
                    >
                      {onPerson && !own(m.from) ? (
                        <button className="avatar-button" title={titled(t('About {name}', { name: displayName(m.from) }), key('person-panel'))} onClick={(e) => (e.stopPropagation(), onPerson(m.from))}>
                          <Avatar person={m.from} />
                        </button>
                      ) : (
                        <Avatar person={m.from} />
                      )}
                      <div className="who">
                        <div>
                          <Named person={m.from} onPerson={own(m.from) ? undefined : onPerson} onMenu={onPersonMenu}>
                            <strong>{own(m.from) ? t('Me') : displayName(m.from)}</strong>
                          </Named>{' '}
                          <span className="muted">{m.accountId === FEEDS && m.from.address ? hostOf(m.from.address) : m.from.address}</span>
                          <SignedMark summary={m} bodies={bodies} version={safetyVersion} />
                          {byWhom.has(m.id) && (
                            <span className="muted via by">
                              {tx('by {name}', {
                                name: (
                                  <Named key="by" person={byWhom.get(m.id)!} onPerson={own(byWhom.get(m.id)!) ? undefined : onPerson} onMenu={onPersonMenu}>
                                    {own(byWhom.get(m.id)!) ? t('you') : displayName(byWhom.get(m.id)!)}
                                  </Named>
                                ),
                              })}
                            </span>
                          )}
                          {lists.has(m.id) && <span className="muted via">{t('via {list}', { list: lists.get(m.id) ?? '' })}</span>}
                          {onUnsubscribe && listed.has(m.id) && (
                            <button className="link unsubscribe" title={titled(t('Unsubscribe'), key('unsubscribe'))} onClick={(e) => (e.stopPropagation(), onUnsubscribe())}>
                              {t('Unsubscribe')}
                            </button>
                          )}
                          {m.draft && <span className="draft-tag">{tag}</span>}
                        </div>
                        {m.accountId !== FEEDS && (
                          <div className="muted small">
                            {tx('to {people}', {
                              people: m.to.length
                                ? m.to.map((p, i) => (
                                    <span key={`${p.address}${i}`}>
                                      {i > 0 && ', '}
                                      <Named person={p} onPerson={own(p) ? undefined : onPerson} onMenu={onPersonMenu}>
                                        {displayName(p)}
                                      </Named>
                                    </span>
                                  ))
                                : t('undisclosed recipients'),
                            })}
                          </div>
                        )}
                      </div>
                      <time className="muted small">{new Date(m.date).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}</time>
                      {/* In a conversation of more than one, each message can be answered or passed on by itself. Pressing a
                          button keeps the text chosen in the message, which the reply quotes. */}
                      {list.length > 1 && !m.draft && thread.accountId !== FEEDS && (
                        <span className="message-actions" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()}>
                          <button className="icon small" aria-label={t('Reply to this message')} title={titled(t('Reply to this message'), key('reply'))} onClick={() => replyTo('reply', m)}>
                            <Reply size={15} />
                          </button>
                          <button className="icon small" aria-label={t('Reply all to this message')} title={titled(t('Reply all to this message'), key('reply-all'))} onClick={() => replyTo('all', m)}>
                            <ReplyAll size={15} />
                          </button>
                          <button className="icon small" aria-label={t('Forward this message')} title={titled(t('Forward this message'), key('forward'))} onClick={() => replyTo('forward', m)}>
                            <Forward size={15} />
                          </button>
                        </span>
                      )}
                    </div>
                    <MessageBody
                      summary={m}
                      bodies={bodies}
                      safetyVersion={safetyVersion}
                      imagesFrom={imagesFrom}
                      dismissed={dismissed}
                      trustedSenders={trustedSenders}
                      onDismiss={onDismiss}
                      imagesShown={imagesShown.has(m.id)}
                      onShowImages={() => setImagesShown((s) => new Set(s).add(m.id))}
                      translated={translated.has(m.id)}
                      onOriginal={() => setTranslated((ids) => new Set([...ids].filter((id) => id !== m.id)))}
                      onShown={() => finding.open && setChanged((n) => n + 1)}
                      isOwn={own} onLoaded={loaded} onTrust={onTrust} onQuickLook={onQuickLook} onSaveAll={onSaveAll} onOpenLink={onOpenLink} onOpenAs={onOpenAs} opensBehind={opensBehind} onShowInvite={onShowInvite} onRemoveInvite={onRemoveInvite} calendarVersion={calendarVersion} onFindMail={onFindMail} onShowEvent={onShowEvent} />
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
                  <button className="message folded" aria-expanded={false} onClick={() => toggle(m)} {...marks}>
                    <Avatar person={m.from} small />
                    <strong>{own(m.from) ? t('Me') : displayName(m.from)}</strong>
                    <span className="snippet">{m.draft ? tag : m.snippet}</span>
                    <time className="muted small">{shortDate(m.date)}</time>
                  </button>
                )}
              </Fragment>
            )
          })}
        </div>
        {/* N and P move between messages while focus stays on the page, so the one they land on is read out from here. */}
        <div className="visually-hidden announce" aria-live="polite" aria-atomic="true">
          {list.length > 1 && focusedMessage ? t('Message {n} of {count}, {who}', { n: focused + 1, count: list.length, who: heard(focusedMessage) }) : ''}
        </div>
        {/* A feed's item is no account's mail, and has nobody to answer. */}
        {thread.accountId !== FEEDS && (
          <button className="reply-hint" onClick={() => (picked && answered === focusedMessage ? onReply('reply', { message: answered }) : onReply('reply'))}>
            {t('Reply to {name} …', { name: own(answered.from) ? displayName(answered.to[0] ?? {}) : displayName(answered.from) })} {key('reply') && <kbd>{key('reply')}</kbd>}
          </button>
        )}
      </article>
      {menu && <ContextMenu {...menu} withKeys onClose={() => setMenu(null)} />}
    </div>
  )
}

/**
 * That a message was encrypted, in a quiet line while that holds; what doesn't hold, a signature or what couldn't be
 * decrypted, as a caution.
 */
/**
 * A link's right-click menu: open it as a click does, or the other way where the browser can be kept behind (behind
 * Dispatch, or in front where pages open behind it), or copy it, or the address of a mailto: link.
 */
function linkCommands(url: string, onOpenLink?: (url: string) => void, onOpenAs?: (url: string, behind: boolean) => void, opensBehind = false, beforeOpen?: (open: () => void) => boolean): Command[] {
  const group = t('Link')
  const address = /^mailto:/i.test(url) ? decodeURIComponent(url.slice(7).split('?')[0]) : ''
  const other = opensBehind ? { id: 'link-front', label: t('Open in front') } : { id: 'link-behind', label: t('Open behind Dispatch') }
  const guarded = (open: () => void) => () => { if (!beforeOpen?.(open)) open() }
  return [
    ...(address ? [] : [{ id: 'link-open', label: t('Open link'), group, run: guarded(() => { if (onOpenLink) onOpenLink(url); else window.open(url, '_blank', 'noreferrer') }) }]),
    ...(address || !onOpenAs ? [] : [{ ...other, group, run: guarded(() => onOpenAs(url, !opensBehind)) }]),
    { id: 'link-copy', label: address ? t('Copy address') : t('Copy link'), group, run: () => void navigator.clipboard?.writeText(address || url).catch(() => {}) },
  ]
}

/** A shield beside the sender's address when the message's signature holds; who signed shows on hover. */
export function SignedMark({ summary, bodies, version }: { summary: Summary; bodies: Bodies; version?: Props['safetyVersion'] }) {
  const [signed, setSigned] = useState(() => bodies.ready(summary)?.security?.signed)
  useEffect(() => {
    let current = true
    bodies.get(summary).then((m) => current && setSigned(m.security?.signed), () => {})
    return () => {
      current = false
    }
  }, [summary.id, version])
  if (!signed?.ok) return null
  const who = [signed.name, signed.address].filter(Boolean).join(' · ')
  const label = t('Signed by {name}', { name: who })
  return (
    <span className="signed-mark" role="img" title={label} aria-label={label}>
      <ShieldCheck size={13} />
    </span>
  )
}

export function SecurityNote({ security: { signed, encrypted } }: { security: Security }) {
  const problems = [
    signed && !signed.ok && t('The signature doesn’t hold. {problem}', { problem: signed.problem ?? '' }),
    encrypted && !encrypted.ok && t('This message is encrypted, and Dispatch can’t open it. {problem}', { problem: encrypted.problem ?? '' }),
  ].filter((p): p is string => Boolean(p))
  return (
    <>
      {problems.length > 0 && (
        <div className="caution" role="note" aria-label={t('Signature and encryption')}>
          <ShieldAlert size={15} className="caution-icon" />
          <div>
            {problems.map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
          </div>
        </div>
      )}
      {encrypted?.ok && (
        <div className="secured" role="note" aria-label={t('Signature and encryption')}>
          <span>
            <Lock size={13} /> {t('Encrypted')}
          </span>
        </div>
      )}
    </>
  )
}

/** One message's body and attachments, shown at once where it was fetched ahead, else fetched as it opens. */
function MessageBody({
  summary,
  bodies,
  safetyVersion,
  imagesFrom,
  dismissed,
  trustedSenders,
  onDismiss,
  imagesShown,
  onShowImages,
  translated,
  onOriginal,
  isOwn,
  onLoaded,
  onTrust,
  onQuickLook,
  onSaveAll,
  onOpenLink,
  onOpenAs,
  opensBehind,
  onShowInvite,
  onRemoveInvite,
  calendarVersion,
  onFindMail,
  onShowEvent,
  onShown,
}: {
  summary: Summary
  bodies: Bodies
  safetyVersion: Props['safetyVersion']
  imagesFrom: string[]
  dismissed: string[]
  trustedSenders: string[]
  onDismiss: Props['onDismiss']
  imagesShown: boolean
  onShowImages: () => void
  /** Whether it shows translated, and what goes back to the message as it came. */
  translated: boolean
  onOriginal: () => void
  isOwn: (p: Person) => boolean
  onLoaded: Props['onLoaded']
  onTrust: Props['onTrust']
  onQuickLook: Props['onQuickLook']
  onSaveAll: Props['onSaveAll']
  onOpenLink: Props['onOpenLink']
  onOpenAs: Props['onOpenAs']
  opensBehind: Props['opensBehind']
  onShowInvite: Props['onShowInvite']
  onRemoveInvite: Props['onRemoveInvite']
  calendarVersion: Props['calendarVersion']
  onFindMail: Props['onFindMail']
  onShowEvent: Props['onShowEvent']
  /** The mail in a frame is in, for find to look in it. */
  onShown?: () => void
}) {
  const key = useKey()
  const [message, setMessage] = useState<Message | null>(() => bodies.ready(summary) ?? null)
  const [error, setError] = useState<string | null>(null)
  const dark = useDarkScheme()
  // In the dark scheme HTML mail shows in dark colours, or as it was sent, when its own look is wanted or set to be.
  const [original, setOriginal] = useState(useAppearance().darkMail === false)
  // Its trackers, which never load, and its HTML without them; see images.ts.
  const trackers = useMemo(() => (message?.html ? trackersIn(message.html) : []), [message])
  const html = useMemo(() => message?.html && withoutTrackers(message.html, trackers), [message, trackers])
  // Images from the web shown one at a time while the rest are off, for now.
  const [shownOne, setShownOne] = useState<string[]>([])
  const showOne = (src: string) => setShownOne((shown) => (shown.includes(src) ? shown : [...shown, src]))
  // The earlier messages it quotes at its end, behind ••• until asked for; see quotes.ts.
  const [whole, setWhole] = useState(false)
  const trimmed = useMemo(() => message && (html ? trimQuote(html, message.subject) : trimTextQuote(message.text, message.subject)), [message, html])
  // The right-click menu of a file or a link in the message, at the pointer.
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  // The link the pointer is on, whose address shows at the reader's foot, and one clicked that asks before it opens.
  const [hovered, setHovered] = useState<{ url: string; x: number; y: number } | null>(null)
  const hover = (url: string | null, x = 0, y = 0) => setHovered(url && /^https?:/i.test(url) ? { url, x, y } : null)
  const [asking, setAsking] = useState<{ url: string; reasons: string[]; onOpen?: () => void } | null>(null)
  const [dismissing, setDismissing] = useState(false)
  // Dismissal hides a message's note. Current URL reputation evidence still guards its links.
  // Trusting the sender keeps authentication failures and warnings about forwarded messages visible.
  const from = message?.from.address?.toLowerCase() ?? ''
  const senderTrusted = Boolean(from) && trustedSenders.includes(from)
  const dismissedHere = Boolean(message?.messageId && dismissed.includes(message.messageId))
  const hints = !message || dismissedHere ? [] : senderTrusted ? (message.whenTrusted ?? []) : (message.hints ?? [])
  const deceptive = !message || dismissedHere || senderTrusted ? [] : (message.deceptive ?? [])
  // Identity trust and per-message dismissals never erase current URL reputation evidence.
  const unsafeLinks = (message?.unsafeLinks ?? []).filter((link) => link.expires > Date.now())
  const shownUnsafeLinks = dismissedHere ? [] : unsafeLinks
  const reputationReason = (link: NonNullable<Message['unsafeLinks']>[number]) => t('{source} lists {url} as a phishing link.', { source: link.source, url: link.url })

  /**
   * What makes a web link worth asking about before it opens: its text being an address on another site, and the message's
   * reasons to doubt where it came from. Asks, and says whether it did.
   */
  function askFirst(url: string, onOpen?: () => void) {
    if (!message || !/^https?:/i.test(url)) return false
    const said = deceptive.find((d) => sameUrl(d.href, url))
    const listed = unsafeLinks.filter((link) => link.expires > Date.now() && sameUrl(link.href, url)).map(reputationReason)
    const reasons = [...listed, ...(said ? [t('The link says {says}, but goes to {goes}.', { says: said.says, goes: said.goes })] : []), ...hints]
    if (!reasons.length) return false
    setAsking({ url, reasons, onOpen })
    return true
  }

  /** A file: Quick Look, Save…, and Save all where the message has more files. */
  function fileMenu(a: Message['attachments'][number], x: number, y: number) {
    const group = t('File')
    const href = attachmentUrl(summary, a.index)
    const save = () => {
      const link = document.createElement('a')
      link.href = href
      link.download = a.filename
      link.click()
    }
    setMenu({
      x,
      y,
      items: [
        ...(onQuickLook ? [{ id: 'file-look', label: t('Quick Look'), group, keys: 'Space', run: () => onQuickLook(summary, a.index) }] : []),
        { id: 'file-save', label: t('Save…'), group, run: save },
        ...(onSaveAll && (message?.attachments.length ?? 0) > 1
          ? [{ id: 'file-save-all', label: t('Save all {n} attachments…', { n: message!.attachments.length }), group, keys: key('save-attachments'), run: () => onSaveAll(summary) }]
          : []),
      ],
    })
  }

  function linkMenu(url: string, x: number, y: number) {
    setMenu({ x, y, items: linkCommands(url, onOpenLink, onOpenAs, opensBehind, (open) => askFirst(url, open)) })
  }

  /** An image left off: show it alone, or copy its address; and the link it is in, if it is in one. */
  function imageMenu(src: string, x: number, y: number, link?: string) {
    const group = t('Image')
    setMenu({
      x,
      y,
      items: [
        { id: 'image-show', label: t('Show image'), group, run: () => showOne(src) },
        { id: 'image-copy', label: t('Copy image address'), group, run: () => void navigator.clipboard?.writeText(src).catch(() => {}) },
        ...(link ? linkCommands(link, onOpenLink, onOpenAs, opensBehind, (open) => askFirst(link, open)) : []),
      ],
    })
  }

  useEffect(() => {
    let current = true
    bodies
      .get(summary)
      .then((m) => current && (setMessage(m), onLoaded(summary, m)))
      .catch((e) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [summary.id, safetyVersion])

  if (error) return <div className="error">{error}</div>
  if (!message)
    return (
      <div className="empty small-empty">
        <span className="spinner" />
      </div>
    )
  const sender = message.from.address?.toLowerCase() ?? ''
  const trusted = imagesShown || imagesOn(summary, message, imagesFrom)
  const domain = domainOf(sender)
  // A post about a page elsewhere leads there, by a card as wide as the post, as that page is what it is about; its
  // title leads to the post.
  const page = message.external ?? message.link
  const where = message.external ? message.external.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '') : ''
  return (
    <>
      {message.external ? (
        <a
          className="linked-page"
          href={message.external}
          target="_blank"
          rel="noopener noreferrer"
          title={titled(t('Open in the browser'), key('browser'))}
          onClick={(e) => onOpenLink && (e.preventDefault(), onOpenLink(message.external!))}
          onContextMenu={(e) => (e.preventDefault(), linkMenu(message.external!, e.clientX, e.clientY))}
        >
          <Globe size={18} className="linked-page-icon" />
          <span className="linked-page-text">
            <span className="host">{hostOf(message.external)}</span>
            {where !== hostOf(message.external) && <span className="address">{where}</span>}
          </span>
          <ArrowUpRight size={18} />
        </a>
      ) : (
        page && (
          <a
            className="item-link"
            href={page}
            target="_blank"
            rel="noopener noreferrer"
            title={titled(t('Open in the browser'), key('browser'))}
            onClick={(e) => onOpenLink && (e.preventDefault(), onOpenLink(page))}
            onContextMenu={(e) => (e.preventDefault(), linkMenu(page, e.clientX, e.clientY))}
          >
            {tx('Read on {site}', { site: <span key="site" className="host">{hostOf(page)}</span> })}
            <ArrowUpRight size={14} />
          </a>
        )
      )}
      {message.action && (
        <a className="item-link" href={message.action.url} target="_blank" rel="noopener noreferrer" title={titled(message.action.url, key('browser'))} onContextMenu={(e) => (e.preventDefault(), linkMenu(message.action!.url, e.clientX, e.clientY))}>
          {tx('{action} on {site}', { action: message.action.name || t('View page'), site: <span key="site" className="host">{hostOf(message.action.url)}</span> })}
          <ArrowUpRight size={14} />
        </a>
      )}
      {hints.length + deceptive.length + shownUnsafeLinks.length > 0 && (
        <div className="caution" role="note" aria-label={t('Reasons to be careful')}>
          <ShieldAlert size={15} className="caution-icon" />
          <div>
            {[...new Set([...shownUnsafeLinks.map(reputationReason), ...hints, ...deceptive.map((d) => t('A link says {says}, but goes to {goes}.', { says: d.says, goes: d.goes }))])].map((hint) => (
              <p key={hint}>{hint}</p>
            ))}
          </div>
          {onDismiss && message.messageId && (
            <button className="link caution-dismiss" onClick={() => setDismissing(true)}>
              {t('Dismiss')}
            </button>
          )}
        </div>
      )}
      {dismissing && onDismiss && message.messageId && (
        <DismissAsk sender={senderTrusted || unsafeLinks.length ? '' : from} listed={unsafeLinks.length > 0} onMessage={() => onDismiss({ messageId: message.messageId! })} onSender={() => onDismiss({ sender: from })} onClose={() => setDismissing(false)} />
      )}
      {message.security && <SecurityNote security={message.security} />}
      {message.mark && <p className="images-off" role="note">{t('Your mail provider validated a brand mark for {domain}.', { domain: message.mark.domain })}</p>}
      <MessageInvite message={message} summary={summary} isOwn={isOwn} onShow={onShowInvite} onRemove={onRemoveInvite} version={calendarVersion} />
      {message.bounce && <BounceCard bounce={message.bounce} at={message.date} onFind={onFindMail} onShowEvent={onShowEvent} />}
      {message.receipt && <ReceiptCard receipt={message.receipt} onFind={onFindMail} />}
      {message.asksReceipt && !summary.draft && <ReceiptAsk summary={summary} message={message} />}
      {html && !trusted && !summary.draft && !isOwn(message.from) && hasRemoteContent(html) ? (
        <div className="images-off">
          <ImageOff size={15} />
          <span>{t('Images are off to prevent tracking.')}</span>
          {trackers.length > 0 && <Trackers trackers={trackers} />}
          <span className="spacer" />
          <button className="link" onClick={onShowImages}>
            {t('Show')}
          </button>
          {sender && (
            <button className="link" title={t('Always show images from {sender}', { sender })} onClick={() => onTrust(sender)}>
              {t('Allow sender')}
            </button>
          )}
          {domain && (
            <button className="link" title={t('Always show images from anyone at {domain}', { domain })} onClick={() => onTrust(`@${domain}`)}>
              {t('Allow domain')}
            </button>
          )}
        </div>
      ) : (
        trackers.length > 0 && (
          <div className="images-off">
            <ShieldCheck size={15} />
            <Trackers trackers={trackers} />
          </div>
        )
      )}
      {translated ? (
        <Translation summary={summary} onOriginal={onOriginal}>
          {linkify}
        </Translation>
      ) : html ? (
        <div className="mail-frame">
          <MailFrame html={(!whole && trimmed) || html} remote={trusted} shown={shownOne} dark={dark && !original} onLink={linkMenu} onImage={imageMenu} onShowImage={showOne} onOpen={askFirst} onHover={hover} onReady={onShown} />
          {dark && (
            <button className="colours" title={original ? t('Dark colors') : t('Original colors')} aria-label={original ? t('Dark colors') : t('Original colors')} onClick={() => setOriginal(!original)}>
              {original ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          )}
        </div>
      ) : (
        <div
          className="plain"
          onContextMenu={(e) => {
            const link = (e.target as HTMLElement).closest('a[href]')
            if (link) (e.preventDefault(), linkMenu((link as HTMLAnchorElement).href, e.clientX, e.clientY))
          }}
          onClick={(e) => {
            const link = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null
            if (link && askFirst(link.href)) e.preventDefault()
          }}
          onMouseMove={(e) => hover(((e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null)?.href ?? null, e.clientX, e.clientY)}
          onMouseLeave={() => hover(null)}
        >
          {linkify((!whole && trimmed) || message.text)}
        </div>
      )}
      {trimmed && !translated && (
        <button className="trimmed" title={whole ? t('Hide quoted text') : t('Show quoted text')} aria-label={whole ? t('Hide quoted text') : t('Show quoted text')} aria-expanded={whole} onClick={() => setWhole(!whole)}>
          <Ellipsis size={16} />
        </button>
      )}
      {message.attachments.length > 0 && (
        <div className="files">
          {message.attachments.map((a) => (
            <span key={a.index} className="attachment" onContextMenu={(e) => (e.preventDefault(), fileMenu(a, e.clientX, e.clientY))}>
              {/* Space on a file, as in the Finder, shows it in Quick Look. */}
              <a
                className="file"
                href={attachmentUrl(summary, a.index)}
                download={a.filename}
                title={a.locked ? t('Password-protected: nothing has checked what is in it') : undefined}
                onKeyDown={(e) => onQuickLook && e.key === ' ' && (e.preventDefault(), e.stopPropagation(), onQuickLook(summary, a.index))}
              >
                {a.locked ? <FileLock size={14} aria-label={t('Password-protected')} /> : <Paperclip size={14} />} {a.filename} <span className="muted">{size(a.size)}</span>
              </a>
              {onQuickLook && (
                <button className="icon" title={titled(t('Quick Look'), 'Space')} aria-label={t('Quick Look {file}', { file: a.filename })} onClick={() => onQuickLook(summary, a.index)}>
                  <Eye size={14} />
                </button>
              )}
            </span>
          ))}
          {onSaveAll && message.attachments.length > 1 && (
            <button className="save-all" title={titled(t('Save all {n} attachments in one folder', { n: message.attachments.length }), key('save-attachments'))} onClick={() => onSaveAll(summary)}>
              <Download size={14} /> {t('Save all')}
            </button>
          )}
        </div>
      )}
      {menu && <ContextMenu {...menu} withKeys onClose={() => setMenu(null)} />}
      {hovered && <LinkTip {...hovered} />}
      {asking && <LinkAsk {...asking} onClose={() => setAsking(null)} />}
    </>
  )
}

/** Whether two links are the same address, as the browser writes them. */
function sameUrl(a: string, b: string) {
  try {
    return new URL(a).href === new URL(b).href
  } catch {
    return a === b
  }
}

/**
 * Dismissing a message's warning for good: for this message alone, or for all its sender's mail (`sender`, '' where it is
 * trusted already). Keeping it is what ↵ and Esc do.
 */
function DismissAsk({ sender, listed, onMessage, onSender, onClose }: { sender: string; listed: boolean; onMessage: () => void; onSender: () => void; onClose: () => void }) {
  const keep = useRef<HTMLButtonElement>(null)
  useEffect(() => keep.current?.focus(), [])
  const then = (act: () => void) => () => (onClose(), act())
  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div
        className="sheet confirm alarm"
        role="alertdialog"
        aria-label={t('Dismiss this warning for good?')}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), onClose())}
      >
        <h2>
          <ShieldAlert size={20} /> {t('Dismiss this warning for good?')}
        </h2>
        <p className="muted">
          {listed
            ? t('Hide this note for this message. Listed links will still ask before opening.')
            : sender
            ? t('Only if you know who sent it. Trusting {sender} hides the warnings on all their mail.', { sender })
            : t('Only if you know who sent it. The warning won’t show again, and the message’s links will open without asking.')}
        </p>
        <div className="confirm-actions">
          <button className="ghost danger" onClick={then(onMessage)}>
            {t('This message only')}
          </button>
          {sender && (
            <button className="ghost danger" onClick={then(onSender)}>
              {t('Always trust {sender}', { sender })}
            </button>
          )}
          <button ref={keep} className="primary" onClick={onClose}>
            {t('Keep warning')} <kbd>↵</kbd>
          </button>
        </div>
      </div>
    </div>
  )
}

/** Where the link under the pointer goes, beside the pointer, kept inside the window. */
function LinkTip({ url, x, y }: { url: string; x: number; y: number }) {
  const tip = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: x + 14, top: y + 20 })
  useLayoutEffect(() => {
    const box = tip.current?.getBoundingClientRect()
    const width = box?.width ?? 0
    const height = box?.height ?? 0
    setAt({
      left: Math.max(8, Math.min(x + 14, window.innerWidth - width - 8)),
      top: y + 20 + height > window.innerHeight - 8 ? y - height - 10 : y + 20,
    })
  }, [url, x, y])
  return (
    <div ref={tip} className="link-tip" style={at}>
      <LinkAddress url={url} className="link-status" />
    </div>
  )
}

/** A web address with its site in bold and the rest of it quieter, as a browser shows where a link goes. */
function LinkAddress({ url, className }: { url: string; className: string }) {
  let site = url
  let rest = ''
  try {
    const parsed = new URL(url)
    site = parsed.hostname
    rest = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    // Not an address the browser reads: shown as it is.
  }
  return (
    <p className={className} title={url}>
      <span className="site">{site}</span>
      <span className="rest">{rest}</span>
    </p>
  )
}

/**
 * Asked before a link in a message with reasons to doubt it opens: where it goes, its site large, and why to doubt it.
 * Not opening is what ↵ and Esc do; opening takes a click, or Tab and ↵.
 */
function LinkAsk({ url, reasons, onOpen, onClose }: { url: string; reasons: string[]; onOpen?: () => void; onClose: () => void }) {
  const no = useRef<HTMLButtonElement>(null)
  useEffect(() => no.current?.focus(), [])
  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div
        className="sheet confirm alarm link-ask"
        role="alertdialog"
        aria-label={t('Open this link?')}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), onClose())}
      >
        <h2>
          <ShieldAlert size={20} /> {t('Open this link?')}
        </h2>
        <p className="link-goes">{t('It goes to')}</p>
        <LinkAddress url={url} className="link-where" />
        <div className="link-why">
          {reasons.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </div>
        <div className="confirm-actions">
          <button className="ghost danger" onClick={() => { onClose(); if (onOpen) onOpen(); else window.open(url, '_blank', 'noreferrer') }}>
            {t('Open anyway')}
          </button>
          <button ref={no} className="primary" onClick={onClose}>
            {t('Don’t open')} <kbd>↵</kbd>
          </button>
        </div>
      </div>
    </div>
  )
}

/** How many trackers mail had, which never load, with who they count opened mail for when pointed at. */
function Trackers({ trackers }: { trackers: Parameters<typeof trackersBy>[0] }) {
  const by = trackersBy(trackers)
  return (
    <span className="trackers" title={t('Never loaded, even with images shown: {names}', { names: by.join(', ') })}>
      {tn(by.length, '{n} tracker blocked', '{n} trackers blocked')}
    </span>
  )
}

/** Whether a message's images show: once asked for, or from senders or domains always allowed, or in a feed's items. */
function imagesOn(summary: Summary, message: Message, imagesFrom: string[], shown = new Set<string>()) {
  // Feed items show their images at once: the user follows the site, and its pictures are much of what it posts.
  return shown.has(summary.id) || summary.accountId === FEEDS || imagesAllowed(message.from.address?.toLowerCase() ?? '', imagesFrom)
}

/** The domain of a mail address, after its @; none for a feed's address. */
const domainOf = (address: string) => (address.includes('@') ? address.slice(address.lastIndexOf('@') + 1) : '')

/** Whether images from an address always show: it is allowed itself, or its whole domain is, kept as `@domain`. */
export const imagesAllowed = (address: string, imagesFrom: string[]) =>
  !!address && (imagesFrom.includes(address) || (!!domainOf(address) && imagesFrom.includes(`@${domainOf(address)}`)))

/** A name in a message's header, which shows its person in the panel, and their menu on a right-click. */
function Named({ person, onPerson, onMenu, children }: { person: Person; onPerson?: (person: Person) => void; onMenu?: (person: Person, at: { x: number; y: number }) => void; children: ReactNode }) {
  if (!onPerson || !person.address) return <>{children}</>
  return (
    <button
      className="person-name"
      title={t('About {name}', { name: displayName(person) })}
      onClick={(e) => (e.stopPropagation(), onPerson(person))}
      onContextMenu={
        onMenu &&
        ((e) => {
          e.preventDefault()
          e.stopPropagation()
          onMenu(person, { x: e.clientX, y: e.clientY })
        })
      }
    >
      {children}
    </button>
  )
}

/** A hue of its own for a person or a domain, from its address or name. */
export const hueFor = (text: string) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)

// Addresses the server had no picture for, and when: most people have none, and every list that shows them would ask again.
const noPicture = new Map<string, number>()
const NO_PICTURE_FOR = 10 * 60_000
/** Asks for every picture again, as after signing in lets the server know more. */
export const forgetMissingPictures = () => noPicture.clear()

/** The person's initials on their colour, covered by their picture once it has loaded, if they have one. */
export function Avatar({ person, small, large }: { person: Person; small?: boolean; large?: boolean }) {
  const name = displayName(person)
  const initials = name.split(/[\s.@]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
  const hue = hueFor(person.address ?? name)
  const address = person.address
  const picture = address && Date.now() - (noPicture.get(address) ?? -Infinity) > NO_PICTURE_FOR && pictureUrl(address)
  const [loaded, setLoaded] = useState<string>()
  return (
    <span className={`avatar${small ? ' small' : ''}${large ? ' large' : ''}`} style={{ '--hue': hue } as CSSProperties}>
      {initials}
      {picture && <img src={picture} alt="" className={loaded === picture ? 'loaded' : undefined} onLoad={() => setLoaded(picture)} onError={() => address && noPicture.set(address, Date.now())} />}
    </span>
  )
}

/** Whether mail would load anything from the web: images, backgrounds, styles or fonts, any of which can tell the sender it was opened. */
export const hasRemoteContent = (html: string) =>
  // Blanks and a quote are each matched one way only, so that long runs of blanks cost no more than their length.
  /\b(?:src|srcset|background|poster)\s*=\s*(?:["']\s*)?(?:https?:)?\/\/|url\(\s*(?:["']\s*)?(?:https?:)?\/\/|<link\b[^<>]*\bhref\s*=\s*(?:["']\s*)?(?:https?:)?\/\//i.test(html)

// Mail is shown with its own styles in a frame without scripts; links open in a new window, which the app hands to the browser.
// The frame cannot read the app's tokens, so its colours repeat those of styles.css, light and dark.
const frameStyle = (dark: boolean, size: number) => {
  const [scheme, ink, page, link, line, muted] = dark
    ? ['dark', '#e6ebee', '#12171b', '#8cadf8', '#283038', '#a3aeb5']
    : ['light', '#192127', '#fff', '#245acb', '#e2e7eb', '#525e66']
  // No referrer: images the user allows must not learn the local server's origin and port.
  return `<base target="_blank"><meta name="referrer" content="no-referrer"><style>
  :root { color-scheme: ${scheme}; }
  /* break-word, not anywhere: anywhere lets tables shrink a narrow column to a letter a line. */
  body { margin: 0; padding: 28px 32px; font: ${size}px/1.6 -apple-system, "Helvetica Neue", Arial, sans-serif; color: ${ink}; background: ${page}; overflow-wrap: break-word; }
  /* The padding inside a body as wide as the frame, as Postmark's width: 100% !important makes it, rather than beside it. */
  body { box-sizing: border-box; }
  /* Mail sized to its frame would grow the frame it is measured by, without end. */
  html, body { height: auto !important; min-height: 0 !important; }
  img { max-width: 100%; height: auto; }
  /* An image left off keeps its place as a box, shown on a click. */
  img[data-blocked-src] { display: inline-block; min-width: 24px; min-height: 24px; border-radius: 4px; background: color-mix(in srgb, ${ink} 7%, transparent) url("data:image/svg+xml,${IMAGE_OFF(muted)}") center / 16px no-repeat; vertical-align: middle; cursor: pointer; }
  a { color: ${link}; }
  /* What ⌘F found, and the match gone to (findInPage.ts). */
  ::highlight(find) { background-color: ${link}38; }
  ::highlight(find-current) { background-color: ${link}80; }
  blockquote { margin: 0 0 0 .5em; padding-left: 1em; border-left: 2px solid ${line}; color: ${muted}; }
  /* Footnotes, as Substack, Markdown and WordPress mark them: a small raised number in the text, and the notes at the end
     each beside its number, both links to the other (goTo). A sup around a number is undone, as the number raises itself. */
  sup:has(> a[href^="#"]:only-child) { vertical-align: baseline; font-size: 1em; line-height: 0; }
  :is(a.footnote-anchor, a.footnote-ref, a[role="doc-noteref"], sup > a[href^="#"], a.footnote-number) { display: inline-block; min-width: 1.6em; padding: 0 .35em; box-sizing: border-box; border-radius: 999px; background: color-mix(in srgb, ${link} 14%, transparent); font-size: .7em; font-weight: 600; line-height: 1.6; text-align: center; text-decoration: none; }
  :is(a.footnote-anchor, a.footnote-ref, a[role="doc-noteref"], sup > a[href^="#"]) { position: relative; top: -.5em; margin: 0 .15em; }
  .footnote { display: flex; gap: .6em; align-items: baseline; margin: .6em 0; border-radius: 6px; font-size: .9em; color: ${muted}; }
  :not(.footnote) + .footnote { margin-top: 2em; padding-top: 1.2em; border-top: 1px solid ${line}; border-radius: 0; }
  .footnote-content > :first-child { margin-top: 0; }
  .footnote-content > :last-child { margin-bottom: 0; }
  a.dispatch-back { margin-left: .3em; text-decoration: none; }
  /* Where a link in the mail went, for a moment. */
  .dispatch-arrived { animation: dispatch-arrived 1.6s ease-out; }
  @keyframes dispatch-arrived { from { background-color: ${link}40; } }
  /* Mail wider than the frame scrolls under the app's thumb (styles.css). */
  ::-webkit-scrollbar { width: 12px; height: 12px; background: transparent; }
  ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-thumb { min-width: 32px; border: 3px solid transparent; border-radius: 999px; background: color-mix(in srgb, ${ink} 24%, transparent); background-clip: padding-box; }
  ::-webkit-scrollbar-thumb:hover, ::-webkit-scrollbar-thumb:active { border-width: 2px; background-color: color-mix(in srgb, ${ink} 45%, transparent); }
</style>`
}
// Lucide's image-off, in a colour of the frame's, for the box of an image left off.
const IMAGE_OFF = (colour: string) =>
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" x2="22" y1="2" y2="22"/><path d="M10.41 10.41a2 2 0 1 1-2.83-2.83"/><line x1="13.5" x2="6" y1="13.5" y2="21"/><line x1="18" x2="21" y1="12" y2="15"/><path d="M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59"/><path d="M21 15V5a2 2 0 0 0-2-2H9"/></svg>`,
  )
// The size of mail's text, with the app's.
const FRAME_TEXT = { small: 13, medium: 14, large: 16 }
// Until images are allowed, the frame loads nothing from the web; what the message carries itself, as data: URIs, still shows.
// Images shown one at a time are let through by their addresses.
const nothingRemote = (allowed: string[] = []) =>
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:${allowed.map((source) => ` ${source}`).join('')}; style-src 'unsafe-inline'; font-src data:">`

/**
 * Mail in its frame. With images off, those from the web stay as boxes (images.ts), and `shown` are let through one by
 * one: a click on a box not in a link shows it (`onShowImage`), a right-click offers to (`onImage`).
 */
export function MailFrame({
  html,
  remote,
  shown,
  dark,
  onLink,
  onImage,
  onShowImage,
  onOpen,
  onHover,
  onReady,
}: {
  html: string
  remote: boolean
  shown?: string[]
  dark: boolean
  onLink?: (url: string, x: number, y: number) => void
  onImage?: (src: string, x: number, y: number, link?: string) => void
  onShowImage?: (src: string) => void
  /** A link clicked, before it opens; true keeps it from opening, as the reader asks about it first. */
  onOpen?: (url: string) => boolean
  /** The link the pointer is on, and where the pointer is in the window, or null when it leaves it. */
  onHover?: (url: string | null, x?: number, y?: number) => void
  /** The mail is in the frame, to be looked in. */
  onReady?: () => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(240)
  const off = useMemo(() => (remote ? null : imagesOff(html, shown)), [html, remote, shown])
  // The frame sends no referrer (frameStyle); the mail may not say otherwise, as the last such tag in a page wins.
  const page = useMemo(() => (dark ? darken(off?.html ?? html) : (off?.html ?? html)).replace(/<meta\b[^<>]*\bname\s*=\s*["']?referrer\b[^<>]*>/gi, ''), [html, off, dark])
  const size = FRAME_TEXT[useAppearance().textSize ?? 'medium']
  const srcDoc = (off ? nothingRemote(off.allowed) : '') + frameStyle(dark, size) + page
  // The documents the frame's size already follows.
  const fitted = useRef(new WeakSet<Document>())

  // The frame's load waits for every image, which from a slow site comes long after the text: its size follows the mail
  // as soon as the mail is read, and the images grow it as they arrive.
  useEffect(() => {
    const before = frame.current?.contentDocument
    let next = requestAnimationFrame(function check() {
      const doc = frame.current?.contentDocument
      if (doc && doc !== before && doc.URL === 'about:srcdoc' && doc.readyState !== 'loading') fit()
      else next = requestAnimationFrame(check)
    })
    return () => cancelAnimationFrame(next)
  }, [srcDoc])

  /** The mail's height: a page is never shorter than its frame, so mail shorter than the frame is measured by its own box,
   * rounded up, as a fraction of a pixel short would scroll. */
  function measure() {
    const doc = frame.current?.contentDocument
    if (!doc) return
    fitWidth(doc)
    const own = Math.ceil(doc.documentElement.getBoundingClientRect().height)
    setHeight(own < frame.current!.clientHeight ? own : Math.max(own, doc.documentElement.scrollHeight))
  }

  function fit() {
    const doc = frame.current?.contentDocument
    if (!doc?.body || fitted.current.has(doc)) return
    fitted.current.add(doc)
    keepHeights(doc)
    backArrows(doc)
    opensOutside(doc)
    // Measured again whenever the mail changes size: an image or a font arrives, or the frame narrows and its text wraps.
    const view = doc.defaultView as (Window & typeof globalThis) | null
    if (view?.ResizeObserver) new view.ResizeObserver(measure).observe(doc.body)
    else measure()
    // Keys typed while the mail has focus still reach the app's shortcuts, but not those typed into a field in it (a
    // survey's): the window would see them from no field. Caps Lock goes along, as the event's own init has no place for it.
    doc.onkeydown = (e) => {
      if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return
      const { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing, bubbles, cancelable } = e
      const modifierCapsLock = e.getModifierState?.('CapsLock')
      window.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing, bubbles, cancelable, modifierCapsLock }))
    }
    // A right-click on an image left off or a link in the mail shows its menu, at the pointer's place in the window;
    // elsewhere it shows none.
    doc.oncontextmenu = (e) => {
      const target = e.target as Element | null
      const link = target?.closest?.('a[href]:not([href^="#"])') as HTMLAnchorElement | null
      const image = target?.closest?.('img[data-blocked-src]')?.getAttribute('data-blocked-src')
      const at = frame.current!.getBoundingClientRect()
      if (image && onImage) (e.preventDefault(), onImage(image, at.left + e.clientX, at.top + e.clientY, link?.href))
      else if (link && onLink) (e.preventDefault(), onLink(link.href, at.left + e.clientX, at.top + e.clientY))
    }
    // A click on an image left off shows it, unless it is a link, which opens as it would with the image there.
    doc.onclick = (e) => {
      const target = e.target as Element | null
      // A link to a place in the mail, as a footnote and the way back from it are, goes there; in the frame it would load
      // the app's own page.
      const place = target?.closest?.('a[href^="#"]')
      if (place) return void (e.preventDefault(), goTo(doc, place.getAttribute('href')!.slice(1)))
      const link = target?.closest?.('a[href]') as HTMLAnchorElement | null
      if (link && onOpen?.(link.href)) return void e.preventDefault()
      const image = target?.closest?.('img[data-blocked-src]')?.getAttribute('data-blocked-src')
      if (image && onShowImage && !link) (e.preventDefault(), onShowImage(image))
    }
    // A middle click on a link opens it in a window of its own, with no click to ask first; the reader asks for it as well.
    doc.onauxclick = (e) => {
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (link && e.button === 1 && onOpen?.(link.href)) e.preventDefault()
    }
    // Where the link under the pointer goes, for the reader to show.
    doc.onmousemove = (e) => {
      const at = frame.current!.getBoundingClientRect()
      onHover?.(((e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null)?.href ?? null, at.left + e.clientX, at.top + e.clientY)
    }
    doc.documentElement.onmouseleave = () => onHover?.(null)
    onReady?.()
  }

  return (
    <iframe
      ref={frame}
      className="mail"
      title={t('Message')}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      style={{ height }}
      onLoad={fit}
    />
  )
}

/** The place in the mail a link to `#id` names, scrolled to the middle of the reader, and shown there for a moment: a
 * footnote as a whole, rather than its number. */
export function goTo(doc: Document, id: string) {
  let name = id
  try {
    name = decodeURIComponent(id)
  } catch {}
  const place = name ? (doc.getElementById(name) ?? doc.getElementsByName(name)[0]) : null
  if (!place) return
  const still = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  place.scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' })
  const shown = place.closest('.footnote') ?? place
  shown.classList.remove('dispatch-arrived')
  void (shown as HTMLElement).offsetWidth
  shown.classList.add('dispatch-arrived')
}

/** Every link of the mail opens in a window of its own, which the app hands to the browser, whatever target the mail names:
 * `_self` or a frame's name would load the page inside the reader instead. */
export function opensOutside(doc: Document) {
  for (const link of doc.querySelectorAll('a[href], area[href]')) if (!link.getAttribute('href')!.startsWith('#')) link.setAttribute('target', '_blank')
}

/** Substack's notes go back to the text only from their numbers: each gets a ↩ at its end too, as Markdown's notes have. */
export function backArrows(doc: Document) {
  for (const note of doc.querySelectorAll('.footnote')) {
    const number = note.querySelector(':scope > a.footnote-number[href^="#"]')
    if (!number || note.querySelector('a.dispatch-back, a.footnote-backref, a[role="doc-backlink"]')) continue
    const back = doc.createElement('a')
    back.className = 'dispatch-back'
    back.href = number.getAttribute('href')!
    back.textContent = '↩'
    back.setAttribute('aria-label', t('Back to the text'))
    const content = note.querySelector('.footnote-content') ?? note
    ;(content.lastElementChild ?? content).append(back)
  }
}

// Mail wider than this shrinks no further, and scrolls sideways instead, as its text would be too small to read.
const SMALLEST = 0.5

/** Mail laid out wider than its frame, as newsletters' tables of fixed width are, shrunk to fit it as Gmail's apps do,
 * rather than scrolled sideways. Measured at its own size each time, with the margin on its right that overflow leaves out. */
function fitWidth(doc: Document) {
  const root = doc.documentElement
  doc.body.style.zoom = ''
  const wide = root.scrollWidth + (parseFloat(doc.defaultView?.getComputedStyle(doc.body).paddingRight ?? '') || 0)
  if (root.scrollWidth > root.clientWidth + 1) doc.body.style.zoom = String(Math.max(root.clientWidth / wide, SMALLEST))
}

/** Images sized by their height alone, as GitHub's avatars are (`height="60"` with `width: auto`), keep that height: the
 * frame's `height: auto`, there so a shrunk image keeps its shape, would otherwise show them as large as the files are. */
export function keepHeights(doc: Document) {
  for (const img of doc.images) {
    const height = img.getAttribute('height')?.trim()
    if (!height || !/^\d+(?:\.\d+)?(?:px)?$/.test(height) || img.style.height) continue
    if (img.hasAttribute('width') && img.style.width !== 'auto') continue
    img.style.height = `${parseFloat(height)}px`
  }
}

/** Text with its web addresses as links, which open in the browser. */
export function linkify(text: string) {
  return text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer">
        {part}
      </a>
    ) : (
      part
    ),
  )
}

/** A web address's site, without www. */
export function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`)
