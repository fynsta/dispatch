import { CaseSensitive, ChevronDown, ChevronUp, CornerDownRight, Forward, Pencil, Reply, ReplyAll, Send, ShieldCheck, TextSearch, Trash2, X } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as KeyEvent, type ReactNode, type RefObject } from 'react'
import { displayName, FEEDS, pictureUrl, type Account, type EventDraft, type Invite, type Message, type Person, type Summary, type TaskSuggestion, type VoiceState } from '../api'
import { ConversationAsk, SuggestedTasks } from '../settings/Ai'
import { useAppearance } from './appearance'
import { answeredBy, asTree, lanesOf } from './branches'
import type { Bodies } from './bodies'
import { ContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import type { ReplyKind } from '../compose/drafts'
import type { Answering } from '../app/useCompose'
import { Label, shortDate } from './MessageList'
import type { Thread } from './threads'
import { locale, t, tx } from '../i18n'
import { findIn, mark, reveal, unmark, type PageMatch } from './findInPage'
import { shown as shownKey, titled, useKey } from '../keys'
import { MessageBody } from './MessageBody'
import { hostOf, imagesOn, linkCommands } from './reading'

/**
 * What the app asks of the reader: to take the keys it knows, which message they are on, and what to print: the
 * conversation's messages, every one, folded or not, but drafts, or just the one they are on, and whether each one's
 * images show.
 */
export type ReaderControl = {
  /** Runs one of the shortcuts for reading, by its ID (see keys.ts); returns whether it was one. */
  act: (id: string) => boolean
  focused: () => Summary | undefined
  /** Goes to one of the conversation's messages by its ID, open, as one listed below its row is clicked while it is read. */
  show: (id: string) => void
  /**
   * The message R, A and F answer, if not the newest: the one text is chosen in, with that text to quote alone, or else
   * the one N, P or a click went to.
   */
  answering: () => Answering | undefined
  printable: (one?: boolean) => { messages: Summary[]; images: (summary: Summary, message: Message) => boolean }
}

/** A conversation to read; what can be done to it is in the app's toolbar. */
export type Props = {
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
  /** An invitation to a meeting Exchange tells of found for a message, which carries none, as `onLoaded` gives one it carries. */
  onInvite?: (invite: Invite) => void
  /** Remove from calendar clicked on a called-off invitation whose event is still there. */
  onRemoveInvite?: (invite: Invite) => void
  /** Changes as the calendars do, for an invitation to see whether its event is still there. */
  calendarVersion?: number
  safetyVersion?: number
  /** Find message clicked on mail that came back: the message it was, by its Message-ID, among all mail. */
  onFindMail?: (messageId: string) => void
  /** Show in calendar clicked on mail that came back: the event whose invitation it was. */
  onShowEvent?: (start: string, id: string) => void
  /** Add to calendar clicked on a flight or hotel stay that has no event. */
  onAddEvent?: (draft: Partial<EventDraft>) => void
  /** The message to open at, as one listed below the conversation's row was clicked; else the first unread, or the newest. */
  startAt?: string
  /** What shows under the subject, such as the task made from the conversation. */
  strip?: ReactNode
  /** Making a task the AI suggested from the conversation, at once or in the line that makes one first; ⌘J offers it. */
  onSuggested?: { make: (s: TaskSuggestion) => Promise<void>; edit: (s: TaskSuggestion) => void }
}

export function Reader({ thread, conversation, account, aliases = [], bodies, imagesFrom, dismissed = [], trustedSenders = [], onDismiss, muted, labels = [], onLabel, ai = false, translate = false, voice, control, onLoaded, onTrust, onReply, onDraft, onDiscard, sending, onQuickLook, onSaveAll, onFocused, onPerson, onPersonMenu, onUnsubscribe, onOpenLink, onOpenAs, opensBehind, onFindMail, onShowEvent, onAddEvent, onShowInvite, onInvite, onRemoveInvite, calendarVersion, safetyVersion, strip, onSuggested, startAt }: Props) {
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
    show(id) {
      const m = list.find((m) => m.id === id)
      if (m) show(m)
    },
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
        <h1
          // A double-click beside the title selects it, where Chromium would select the gap to the message below.
          onDoubleClick={(e) => {
            const selection = getSelection()
            const range = selection?.rangeCount ? selection.getRangeAt(0) : null
            if (!range || (e.currentTarget.contains(range.startContainer) && e.currentTarget.contains(range.endContainer))) return
            range.selectNodeContents(e.currentTarget.firstChild!)
          }}
        >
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
                              people: m.to.length ? <PeopleList people={m.to} onPerson={onPerson} onPersonMenu={onPersonMenu} own={own} /> : t('undisclosed recipients'),
                            })}
                          </div>
                        )}
                        {m.accountId !== FEEDS && <Copied summary={m} bodies={bodies} version={safetyVersion} onPerson={onPerson} onPersonMenu={onPersonMenu} own={own} />}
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
                      isOwn={own} onLoaded={loaded} onTrust={onTrust} onQuickLook={onQuickLook} onSaveAll={onSaveAll} onOpenLink={onOpenLink} onOpenAs={onOpenAs} opensBehind={opensBehind} onShowInvite={onShowInvite} onInvite={onInvite} onRemoveInvite={onRemoveInvite} calendarVersion={calendarVersion} onFindMail={onFindMail} onShowEvent={onShowEvent} onAddEvent={onAddEvent} />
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

/** The names in a header's line, each opening its person. */
function PeopleList({ people, own, onPerson, onPersonMenu }: { people: Person[]; own: (p: Person) => boolean; onPerson?: (person: Person) => void; onPersonMenu?: (person: Person, at: { x: number; y: number }) => void }) {
  return (
    <>
      {people.map((p, i) => (
        <span key={`${p.address}${i}`}>
          {i > 0 && ', '}
          <Named person={p} onPerson={own(p) ? undefined : onPerson} onMenu={onPersonMenu}>
            {displayName(p)}
          </Named>
        </span>
      ))}
    </>
  )
}

/** The lines under a message's recipients saying whom it was copied to and blind copied to, once its header is loaded. */
function Copied({ summary, bodies, version, own, onPerson, onPersonMenu }: { summary: Summary; bodies: Bodies; version?: Props['safetyVersion']; own: (p: Person) => boolean; onPerson?: (person: Person) => void; onPersonMenu?: (person: Person, at: { x: number; y: number }) => void }) {
  const [copied, setCopied] = useState(() => {
    const m = bodies.ready(summary)
    return { cc: m?.cc ?? [], bcc: m?.bcc ?? [] }
  })
  useEffect(() => {
    let current = true
    bodies.get(summary).then((m) => current && setCopied({ cc: m.cc ?? [], bcc: m.bcc ?? [] }), () => {})
    return () => {
      current = false
    }
  }, [summary.id, version])
  return (
    <>
      {copied.cc.length > 0 && <div className="muted small copied">{tx('cc {people}', { people: <PeopleList people={copied.cc} own={own} onPerson={onPerson} onPersonMenu={onPersonMenu} /> })}</div>}
      {copied.bcc.length > 0 && <div className="muted small copied">{tx('bcc {people}', { people: <PeopleList people={copied.bcc} own={own} onPerson={onPerson} onPersonMenu={onPersonMenu} /> })}</div>}
    </>
  )
}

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
