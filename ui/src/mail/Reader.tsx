import { CaseSensitive, ChevronDown, ChevronUp, CornerDownRight, Forward, Pencil, Quote, Reply, ReplyAll, Send, ShieldCheck, TextSearch, Trash2, X } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as KeyEvent, type ReactNode, type RefObject } from 'react'
import { displayName, FEEDS } from '../api'
import { useAsked } from '../useCalled'
import type { QuickLook } from './FileViewer'
import { ConversationAsk } from '../ai/ConversationAsk'
import { SuggestedTasks } from '../ai/SuggestedTasks'
import { foreign, useTranslated, type Translatable, type Translating } from '../ai/Translation'
import { sameLanguage } from '../../../server/translation/translators.ts'

const UNTRANSLATABLE: Translatable = { by: 'ai', translates: () => false }
import { SenderAvatar } from '../components/Avatar'
import { useAppearance } from './appearance'
import { answeredBy, asTree, lanesOf } from './branches'
import { answeringMissing, isQuoted, quotedBy, withQuoted } from './quoted'
import type { Bodies } from './bodies'
import { ContextMenu } from '../components/ContextMenu'
import { FileCount } from '../components/FileCard'
import type { Command } from '../components/Palette'
import type { ReplyKind } from '../compose/drafts'
import type { Answering } from '../app/useCompose'
import { Label, shortDate } from './MessageList'
import type { Thread } from './threads'
import { t, tn, tx } from '../i18n'
import { stamp } from '../times'
import { findIn, mark, reveal, unmark, type PageMatch } from './findInPage'
import { composingKey, shown as shownKey, titled, useKey } from '../keys'
import { MessageBody } from './MessageBody'
import { FIELDS, Named, Recipients, recipientName, type Field } from './Recipients'
import { linkCommands, type Images } from './reading'
import { shownHost } from '../../../server/net/hosts.ts'
import type { Account } from '../../../server/api/accounts.js'
import type { EventDraft, Invite } from '../../../server/api/calendar.js'
import type { Message, Person, Summary } from '../../../server/api/mail.js'
import type { TaskSuggestion } from '../../../server/api/ai.js'
import type { VoiceState } from '../../../server/api/voice.js'

/** The app's handle on the reader: forwards shortcuts, reports the focused message, and says what to print. */
export type ReaderControl = {
  /** Runs a reading shortcut by ID (see keys.ts); returns whether the reader handled it. */
  act: (id: string) => boolean
  focused: () => Summary | undefined
  /** Opens and scrolls to one of the conversation's messages by ID (used when a message listed below its row is clicked). */
  show: (id: string) => void
  /**
   * The message R, A and F answer when it isn't the newest: the one with chosen text (quoting only that text), else
   * the one N, P or a click went to.
   */
  answering: () => Answering | undefined
  /** The messages to print: all but drafts (folded or not), or only the focused one. */
  printable: (one?: boolean) => { messages: Summary[] }
}

/** A conversation to read; actions on it live in the app's toolbar. */
export type Props = {
  thread: Thread
  /** The whole conversation, oldest first; where it can't be looked up, the thread's own messages. */
  conversation: Summary[]
  account?: Account
  /** The account's other addresses that are also the user's (Send as, Gmail's send-as). */
  aliases?: string[]
  /** Source of message bodies; those fetched ahead are available immediately. */
  bodies: Bodies
  images: Images
  /** Messages whose warning notes were dismissed; listed links still ask before opening. */
  dismissed?: string[]
  /** Senders trusted from a warning; their mail shows only the warnings listed in `whenTrusted`. */
  trustedSenders?: string[]
  /** Dismisses a warning for good: for one message, or for all of its sender's mail. */
  onDismiss?: (how: { messageId: string } | { sender: string }) => void
  muted?: boolean
  /** On Gmail: the conversation's labels, each with its color if it has one. */
  labels?: { name: string; color?: string }[]
  /** A label was clicked; shows its list. */
  onLabel?: (path: string) => void
  /** Whether ⌘J asks AI about the conversation (Settings → AI is on and ready). */
  ai?: boolean
  /** What translates mail, for ⌘K → Translate this conversation and the offer, also for feed items; nothing can when left out. */
  translator?: Translatable
  /** The languages whose mail isn't offered translated; `onUntranslated` adds one. */
  untranslated?: string[]
  onUntranslated: (language: string) => void
  /** The languages whose mail shows translated as it opens; `onAlwaysTranslated` adds one. */
  alwaysTranslated?: string[]
  onAlwaysTranslated?: (language: string) => void
  /** Dictation settings, for ⌘D in the bar that asks about the conversation. */
  voice?: VoiceState
  control?: RefObject<ReaderControl | null>
  onLoaded: (summary: Summary, message: Message) => void
  /** Reply or forward the newest message, or `to`, a message chosen in the conversation. */
  onReply: (kind: ReplyKind, to?: Answering) => void
  /** A draft in the conversation: Edit opens it in the composer, Send sends it as is. */
  onDraft?: (draft: Summary, send: boolean) => void
  /** Whether a draft is on its way out: 'sending' (Undo can still recall it) or 'waiting' for its server. */
  sending?: (draft: Summary) => 'sending' | 'waiting' | 'sent' | undefined
  /** Deletes a draft for good rather than moving it to Trash. */
  onDiscard?: (draft: Summary) => void
  /** Shows an attachment without saving it. */
  quickLook?: QuickLook
  /** Whether the app draws pictures of documents' first pages for their cards. */
  thumbnails?: boolean
  /** Save all was clicked under a message with several attachments; saves them into one folder. */
  onSaveAll?: (summary: Summary) => void
  /** Reports which message N and P are on; the person panel shows its people. */
  onFocused?: (summary: Summary) => void
  /** Someone's picture was clicked; shows them in the person panel. */
  onPerson?: (person: Person) => void
  /** Someone's picture or name was right-clicked; opens their menu at the pointer. */
  onPersonMenu?: (person: Person, at: { x: number; y: number }) => void
  /** Unsubscribe was clicked beside a sender whose message came through a list. */
  onUnsubscribe?: () => void
  /** Each feed's icon version (null without an icon), so its items show the site's icon as their sender. */
  feedIcons?: ReadonlyMap<string, string | null | undefined>
  /** A feed item's sender was clicked; shows its feed. */
  onFeed?: (feed: string) => void
  /** Opens a feed item's page (like ⇧O); without it the link opens like any other. */
  onOpenLink?: (url: string) => void
  /**
   * Opens a link from its right-click menu in the browser behind Dispatch or in front, where the browser can be kept
   * behind; the menu offers the way a plain click doesn't (`opensBehind` says which that is).
   */
  onOpenAs?: (url: string, behind: boolean) => void
  /** Whether a click opens a page behind Dispatch (Settings → Feeds). */
  opensBehind?: boolean
  /** An invitation's title was clicked; shows its day in the calendar. Without it the title is plain text. */
  onShowInvite?: (invite: Invite) => void
  /** Reports an invitation to an Exchange meeting found for a message that carries none (`onLoaded` reports the ones it carries). */
  onInvite?: (invite: Invite) => void
  /** Remove from calendar was clicked on a cancelled invitation whose event still exists. */
  onRemoveInvite?: (invite: Invite) => void
  /** The user answered Yes, Maybe or No on an invitation. */
  onAnsweredInvite?: () => void
  /** Changes when the calendars do, so an invitation can recheck whether its event still exists. */
  calendarVersion?: number
  safetyVersion?: number
  /** Find message was clicked on a bounce: searches all mail for the original by its Message-ID. */
  onFindMail?: (messageId: string) => void
  /** Show in calendar was clicked on a bounce: shows the event whose invitation bounced. */
  onShowEvent?: (start: string, id: string) => void
  /** Add to calendar was clicked on a booking card: makes the events of those of its bookings that have none. */
  onAddEvents?: (drafts: Partial<EventDraft>[]) => void
  /** The message to open at (clicked below the conversation's row); otherwise the first unread, or the newest. */
  startAt?: string
  /** Content under the subject, such as the task made from the conversation. */
  strip?: ReactNode
  /** Creates a task the AI suggested, immediately (`make`) or via the editing bar (`edit`); offered by ⌘J. */
  onSuggested?: { make: (s: TaskSuggestion) => Promise<void>; edit: (s: TaskSuggestion) => void }
}

export function Reader({ thread, conversation, account, aliases = [], bodies, images, dismissed = [], trustedSenders = [], onDismiss, muted, labels = [], onLabel, ai = false, translator = UNTRANSLATABLE, untranslated = [], onUntranslated, alwaysTranslated = [], onAlwaysTranslated, voice, control, onLoaded, onReply, onDraft, onDiscard, sending, quickLook, thumbnails, onSaveAll, onFocused, onPerson, onPersonMenu, onUnsubscribe, feedIcons, onFeed, onOpenLink, onOpenAs, opensBehind, onFindMail, onShowEvent, onAddEvents, onShowInvite, onInvite, onRemoveInvite, onAnsweredInvite, calendarVersion, safetyVersion, strip, onSuggested, startAt }: Props) {
  // The right-click menu of a feed item's title link.
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  const key = useKey()
  // With the messages that replies quote and the conversation lacks, read from those replies once their bodies load.
  const [bodiesRead, setBodiesRead] = useState(0)
  const byTime = useMemo(() => withQuoted(conversation, bodies.ready), [conversation, bodiesRead])
  useEffect(() => {
    let on = true
    const waiting = answeringMissing(conversation).filter((m) => !bodies.ready(m))
    if (waiting.length) Promise.allSettled(waiting.map((m) => bodies.get(m))).then(() => on && setBodiesRead((n) => n + 1))
    return () => void (on = false)
  }, [conversation])
  const newest = conversation.at(-1)!
  // Settings → Appearance sets the layout: by time, as a tree, or by time in lanes; N and P follow the displayed order.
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
  // Unread messages and the newest start open; the others show as one-line rows that a click opens.
  const unread = useRef(new Set(thread.messages.filter((m) => !m.seen).map((m) => m.id)))
  const [toggled, setToggled] = useState(new Map<string, boolean>())
  const isOpen = (m: Summary) => toggled.get(m.id) ?? (unread.current.has(m.id) || m.id === start.current || m === newest)
  // N and P move between messages, starting at the first unread one, else the newest. When the conversation is opened
  // from a message in the folder, that message stays focused even if a later reply exists.
  const [focusId, setFocusId] = useState(() => startAt ?? (thread.messages.find((m) => !m.seen) ?? thread.latest).id)
  const start = useRef(focusId)
  // Whether N, P or a click chose a message; R then answers it instead of the newest.
  const [picked, setPicked] = useState(false)
  const found = list.findIndex((m) => m.id === focusId)
  const focused = found >= 0 ? found : list.indexOf(newest)
  const root = useRef<HTMLDivElement>(null)
  const scroller = () => root.current?.parentElement
  const scrollTo = useRef<string | null>(null)
  // ⌘J: AI's answer about the conversation, shown at the top.
  const [asking, setAsking] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  // Whether the conversation shows translated, and from which language where known; `off` once Show original is chosen,
  // so mail in a language always translated stays as written.
  const [translatedThread, setTranslatedThread] = useState<{ id: string; from?: string; off?: boolean } | null>(null)
  const translated = translatedThread?.id === thread.id && !translatedThread.off ? translatedThread : null
  const translate = (from?: string) => setTranslatedThread({ id: thread.id, from })
  const translatingOf = (m: Summary): Translating => ({
    shown: Boolean(translated) && !own(m.from),
    onOriginal: () => setTranslatedThread({ id: thread.id, off: true }),
    onTranslate: translate,
    onAlways: onAlwaysTranslated && ((language) => (onAlwaysTranslated(language), translate(language))),
    ...translator,
    untranslated,
    onUntranslated,
  })
  const translateAsOpened = (summary: Summary, language?: string) => {
    if (own(summary.from) || !foreign(language, translator) || !alwaysTranslated.some((one) => sameLanguage(one, language))) return
    setTranslatedThread((was) => (was?.id === thread.id ? was : { id: thread.id, from: language }))
  }
  // IDs of messages that came through a list; they offer Unsubscribe beside the sender once loaded.
  const [listed, setListed] = useState(new Set<string>())
  // Names of the mailing lists messages came through, by message ID, shown after the sender.
  const [lists, setLists] = useState(new Map<string, string>())
  // Who actually sent a message on behalf of its From person, by message ID, shown after the sender (who in a team replied).
  const [byWhom, setByWhom] = useState(new Map<string, Person>())
  const loaded: Props['onLoaded'] = (summary, message) => {
    if (isQuoted(summary)) return
    const by = message.by
    if (by) setByWhom((known) => (known.get(summary.id)?.address === by.address ? known : new Map(known).set(summary.id, by)))
    if (message.unsubscribe) setListed((ids) => (ids.has(summary.id) ? ids : new Set(ids).add(summary.id)))
    const list = message.list
    if (list) setLists((names) => (names.get(summary.id) === list.name ? names : new Map(names).set(summary.id, list.name)))
    translateAsOpened(summary, message.language)
    onLoaded(summary, message)
  }
  const toggle = (m: Summary) => (setToggled((was) => new Map(was).set(m.id, !isOpen(m))), setFocusId(m.id), setPicked(true))

  /** Opens a message and scrolls to it (used by the "in reply to" row). */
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

  // Recipient lines unfolded to show everyone, keyed as `${message id} ${field}`.
  const [unfolded, setUnfolded] = useState(new Set<string>())
  /** Unfolds the message's lines for these fields, or folds them if any is unfolded. */
  function unfold(m: Summary, fields: Field[]) {
    setUnfolded((was) => {
      const keys = fields.map((field) => `${m.id} ${field}`)
      const open = keys.some((k) => was.has(k))
      const next = new Set(was)
      for (const k of keys) open ? next.delete(k) : next.add(k)
      return next
    })
  }

  /** O: opens every message; if all are open, folds all but the focused one. */
  function openAll() {
    const all = list.every(isOpen)
    setToggled(new Map(list.map((m, i) => [m.id, !all || i === focused])))
  }

  // ⌘F: find in every message of the conversation; folded messages open as soon as there is a query. The query is
  // kept for the next time find opens.
  const [finding, setFinding] = useState({ open: false, query: '', matchCase: false })
  const [matches, setMatches] = useState<PageMatch[]>([])
  const [match, setMatch] = useState(-1)
  // Incremented whenever the displayed content changes (a message loads or opens) so find searches again.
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

  /** ↵ and ⌘G go to the next match, ⇧↵ and ⇧⌘G to the previous one, wrapping at the ends. */
  function goFind(step: 1 | -1) {
    if (matches.length) setMatch((match + step + matches.length) % matches.length)
  }

  function closeFind() {
    setFinding((f) => ({ ...f, open: false }))
    setMatches([])
    setMatch(-1)
  }

  function onFindKey(e: KeyEvent<HTMLInputElement>) {
    if (composingKey(e)) return
    const command = e.metaKey || e.ctrlKey
    const letter = e.code?.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase()
    if (e.key === 'Enter' && !command) goFind(e.shiftKey ? -1 : 1)
    else if (command && letter === 'g') goFind(e.shiftKey ? -1 : 1)
    else if (command && letter === 'f') e.currentTarget.select()
    else if (e.key === 'Escape') closeFind()
    // The app's other shortcuts fall through.
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  useEffect(() => {
    if (finding.open) (findField.current?.focus(), findField.current?.select())
  }, [asked])

  // Searches again when the query or the displayed content changes: for a new query it starts at the first match,
  // otherwise it keeps the current one.
  useEffect(() => {
    const container = conversationBox.current
    if (!finding.open || !container) return
    const hits = findIn(container, finding.query, finding.matchCase)
    const searched = `${finding.matchCase} ${finding.query}`
    setMatches(hits)
    setMatch((at) => (!hits.length ? -1 : looked.current !== searched ? 0 : Math.min(Math.max(at, 0), hits.length - 1)))
    looked.current = searched
  }, [finding, changed])

  // The content changes as messages load and open; the frames signal when their mail is in.
  useEffect(() => {
    const container = conversationBox.current
    if (!finding.open || !container) return
    let soon: ReturnType<typeof setTimeout> | undefined
    const again = () => (clearTimeout(soon), (soon = setTimeout(() => setChanged((n) => n + 1), 60)))
    const observer = new MutationObserver(again)
    observer.observe(container, { childList: true, subtree: true, characterData: true })
    return () => (observer.disconnect(), clearTimeout(soon))
  }, [finding.open])

  useEffect(() => {
    const container = conversationBox.current
    if (!container || !finding.open) return
    mark(container, matches, match)
    return () => unmark(container)
  }, [finding.open, matches, match])

  // Scrolls the current match into view, once per change of match.
  useEffect(() => {
    const pane = scroller()
    if (finding.open && matches[match] && pane) reveal(matches[match], pane)
  }, [match, finding.query, finding.matchCase, matches.length > 0])

  if (control) control.current = {
    act(id) {
      if (id === 'next-message' || id === 'previous-message') go(id === 'next-message' ? 1 : -1)
      else if (id === 'open-all') openAll()
      else if (id === 'recipients' && list[focused]) unfold(list[focused], FIELDS)
      else if (id === 'files') return firstFileOf(list[focused])
      else if (id === 'find') openFind()
      // Esc closes find before it leaves the conversation.
      else if (id === 'close-find' && finding.open) closeFind()
      else if (id === 'ai' && ai) setAsking((open) => !open)
      else if (id === 'ai-tasks' && ai && onSuggested) (setAsking(false), setSuggesting(true))
      else if (id === 'translate' && translator.translates()) translate()
      // Space scrolls a page down, ⇧Space a page up.
      else if (id === 'page-down' || id === 'page-up') scroller()?.scrollBy({ top: (id === 'page-up' ? -0.85 : 0.85) * scroller()!.clientHeight, behavior: 'smooth' })
      else return false
      return true
    },
    focused: () => list[focused],
    show(id) {
      const m = list.find((m) => m.id === id)
      if (m) show(m)
    },
    answering: () => chosenText() ?? (picked && !list[focused].draft ? { message: list[focused] } : undefined),
    printable: (one) => ({ messages: one ? list.slice(focused, focused + 1) : list.filter((m) => !m.draft) }),
  }

  /** Puts the keyboard on the first file of message `m`; false when it has none. */
  function firstFileOf(m: Summary | undefined) {
    const file = m && conversationBox.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(m.id)}"] :is(.file-card, .message-photo)`)
    file?.focus()
    return Boolean(file)
  }

  /** The selected text and the message it is in: from a message's iframe (focused while its text is selected) or, for plain text, from the page. */
  function chosenText(): Answering | undefined {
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

  /** Replies to or forwards one message, quoting the text selected in it if any. */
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

  // The pane scrolls the list and the conversation read before too, and would keep their place.
  useLayoutEffect(() => {
    const pane = scroller()
    if (pane) pane.scrollTop = 0
  }, [])

  // Once the whole conversation has loaded, the message it opens at is scrolled to the top if the messages before it push
  // it below the pane's upper half; only then, so that a later change to the conversation leaves the reader where it is.
  const placed = useRef(false)
  useLayoutEffect(() => {
    if (!conversation || placed.current) return
    placed.current = true
    const pane = scroller()
    const message = root.current?.querySelector(`[data-id="${CSS.escape(start.current)}"]`)
    if (pane && message && message.getBoundingClientRect().top - pane.getBoundingClientRect().top > pane.clientHeight / 2) message.scrollIntoView({ block: 'start' })
  }, [conversation])

  useEffect(() => {
    const id = scrollTo.current
    if (!id) return
    scrollTo.current = null
    root.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [focusId, toggled])

  // Whether a person is the user: the account's address or one it sends as. Shown as "Me" and not treated as an invitation guest.
  const own = (p: Person) => {
    const address = p.address?.toLowerCase()
    return Boolean(address) && (address === account?.email.toLowerCase() || aliases.some((a) => a.toLowerCase() === address))
  }
  const answered = (picked && !focusedMessage?.draft && focusedMessage) || conversation.findLast((m) => !m.draft && !own(m.from)) || newest
  // AI reads the messages from the server, which holds no quoted ones; their replies' quotes carry them.
  const onServer = list.filter((m) => !m.draft && !isQuoted(m))
  // Translated, the subject and the one-line rows of others' messages show in the reading language too.
  const others = list.filter((m) => !m.draft && !own(m.from))
  const heading = useTranslated({ accountId: thread.latest.accountId, texts: translated ? [thread.subject, ...others.map((m) => m.snippet ?? '')] : null, from: translated?.from, by: translator.by })
  const snippetOf = (m: Summary) => (others.includes(m) ? heading.translations?.[others.indexOf(m) + 1] : undefined) ?? m.snippet
  const subject = heading.translations?.[0] || thread.subject
  const sender = (m: Summary, small?: boolean) => <SenderAvatar person={m.from} feed={m.feed} icon={m.feed && feedIcons?.get(m.feed)} small={small} />
  const showSender = (m: Summary) => (m.feed ? onFeed && (() => onFeed(m.feed!)) : onPerson && !own(m.from) ? () => onPerson(m.from) : undefined)
  const feedTitle = (m: Summary) => t('Show {feed}', { feed: displayName(m.from) })
  // Screen-reader label for a message: sender and date.
  const heard = (m: Summary) => t('From {name}, {date}', { name: own(m.from) ? t('Me') : displayName(m.from), date: stamp(new Date(m.date)) })

  return (
    <div className="reader" ref={root}>
      <article className="reader-page">
        <h1
          // A double-click beside the title selects the title; Chromium would otherwise select the gap to the message below.
          onDoubleClick={(e) => {
            const selection = getSelection()
            const range = selection?.rangeCount ? selection.getRangeAt(0) : null
            if (!range || (e.currentTarget.contains(range.startContainer) && e.currentTarget.contains(range.endContainer))) return
            range.selectNodeContents(e.currentTarget.firstChild!)
          }}
        >
          {/* A feed item's title links to its page. */}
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
              {subject || t('(no subject)')}
            </a>
          ) : (
            heading.translations?.[0] ? <span title={thread.subject}>{subject}</span> : subject || t('(no subject)')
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
              <button className="icon small" aria-label={t('Previous match')} title={titled(t('Previous match'), shownKey('⇧⌘G'))} disabled={!matches.length} onMouseDown={(e) => e.preventDefault()} onClick={() => goFind(-1)}>
                <ChevronUp size={15} />
              </button>
              <button className="icon small" aria-label={t('Next match')} title={titled(t('Next match'), shownKey('⌘G'))} disabled={!matches.length} onMouseDown={(e) => e.preventDefault()} onClick={() => goFind(1)}>
                <ChevronDown size={15} />
              </button>
              <button className="icon small" aria-label={t('Close')} title={titled(t('Close'), 'Esc')} onClick={closeFind}>
                <X size={14} />
              </button>
            </span>
          </div>
        )}
        <div className="conversation" ref={conversationBox}>
          {list.map((m, i) => {
            // A run of messages read out of one reply's quote sits in a panel, whose heading says so once.
            const by = quotedBy(m)
            // The N/P focus marker only shows when there is more than one message to move between.
            const marks = {
              'data-run-end': (by && quotedBy(list[i + 1]) !== by) || undefined,
              'data-id': m.id,
              'data-focused': (list.length > 1 && i === focused) || undefined,
              'aria-current': (list.length > 1 && i === focused) || undefined,
              // Depth in the tree, or the lane.
              ...(depths.get(m.id) && { 'data-depth': true, style: { '--depth': Math.min(depths.get(m.id)!, 4) } as CSSProperties }),
              ...(lanes.has(m.id) && { 'data-lane': lanes.get(m.id)! % 4, style: { '--lane': Math.min(lanes.get(m.id)!, 3) } as CSSProperties }),
            }
            // In the time layout, a message that answers a different message than the one before it says which; clicking jumps there.
            const answered = answers.get(m.id)
            const jump = layout === 'time' && i > 0 && answered && answered !== list[i - 1] && (
              <button className="in-reply-to" onClick={() => show(answered)}>
                <CornerDownRight size={13} aria-hidden />
                <span className="to">{t('to {name}', { name: recipientName(answered.from, own) })}</span>
                <span className="snippet">{answered.snippet}</span>
              </button>
            )
            const going = m.draft ? sending?.(m) : undefined
            const tag = going === 'waiting' ? t('Not sent yet') : going ? t('Sending…') : t('Draft')
            const run = by && quotedBy(list[i - 1]) !== by ? list.slice(i).findIndex((next) => quotedBy(next) !== by) : 0
            const head = by && run !== 0 && (
              <div className="quoted-run-head">
                <Quote size={13} aria-hidden />
                {tn(run < 0 ? list.length - i : run, 'An earlier message you weren’t sent', '{n} earlier messages you weren’t sent')}
                <span aria-hidden>·</span>
                <button className="link" onClick={() => show(by)}>
                  {own(by.from) ? t('from your reply') : t('from {name}’s reply', { name: displayName(by.from) })}
                </button>
              </div>
            )
            return (
              <Fragment key={m.id}>
                {jump}
                {head}
                {isOpen(m) ? (
                  <section className={m.draft ? `reader-message is-draft${going ? ' is-sending' : ''}` : isQuoted(m) ? 'reader-message is-quoted' : 'reader-message'} aria-label={heard(m)} {...marks}>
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
                      {showSender(m) ? (
                        <button
                          className="avatar-button"
                          title={m.feed ? feedTitle(m) : titled(t('About {name}', { name: displayName(m.from) }), key('person-panel'))}
                          onClick={(e) => (e.stopPropagation(), showSender(m)!())}
                        >
                          {sender(m)}
                        </button>
                      ) : (
                        sender(m)
                      )}
                      <div className="reader-who">
                        <div>
                          <Named person={m.from} onPerson={showSender(m)} title={m.feed && feedTitle(m)} onMenu={onPersonMenu}>
                            <strong>{own(m.from) ? t('Me') : displayName(m.from)}</strong>
                          </Named>{' '}
                          <span className="muted">{m.accountId === FEEDS && m.from.address ? shownHost(m.from.address) : m.from.address}</span>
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
                          <Recipients
                            summary={m}
                            bodies={bodies}
                            version={safetyVersion}
                            unfolded={(field) => unfolded.has(`${m.id} ${field}`)}
                            onToggle={(field) => unfold(m, [field])}
                            onPerson={onPerson}
                            onPersonMenu={onPersonMenu}
                            own={own}
                          />
                        )}
                      </div>
                      <time className="muted small">{isQuoted(m) && m.quoted.date ? m.quoted.date : stamp(new Date(m.date))}</time>
                      {/* The buttons preserve the text selection, which the reply quotes. */}
                      {!m.draft && thread.accountId !== FEEDS && (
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
                      images={images}
                      dismissed={dismissed}
                      trustedSenders={trustedSenders}
                      onDismiss={onDismiss}
                      translating={translatingOf(m)}
                      onShown={() => finding.open && setChanged((n) => n + 1)}
                      isOwn={own} onLoaded={loaded} quickLook={quickLook} thumbnails={thumbnails} onSaveAll={onSaveAll} onOpenLink={onOpenLink} onOpenAs={onOpenAs} opensBehind={opensBehind} onShowInvite={onShowInvite} onInvite={onInvite} onRemoveInvite={onRemoveInvite} onAnsweredInvite={onAnsweredInvite} calendarVersion={calendarVersion} onFindMail={onFindMail} onShowEvent={onShowEvent} onAddEvents={onAddEvents} onPerson={onPerson} onPersonMenu={onPersonMenu} />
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
                  <button className={isQuoted(m) ? 'reader-message folded is-quoted' : 'reader-message folded'} aria-expanded={false} onClick={() => toggle(m)} {...marks}>
                    {sender(m, true)}
                    <strong>{own(m.from) ? t('Me') : displayName(m.from)}</strong>
                    <span className="snippet">{m.draft ? tag : snippetOf(m)}</span>
                    {!!m.files?.length && <FileCount n={m.files.length} className="folded-files" />}
                    <time className="muted small">{isQuoted(m) && m.quoted.date ? m.quoted.date : shortDate(m.date)}</time>
                  </button>
                )}
              </Fragment>
            )
          })}
        </div>
        {/* N and P move between messages while focus stays on the page, so the new message is announced from here. */}
        <div className="visually-hidden announce" aria-live="polite" aria-atomic="true">
          {list.length > 1 && focusedMessage ? t('Message {n} of {count}, {who}', { n: focused + 1, count: list.length, who: heard(focusedMessage) }) : ''}
        </div>
        {/* Feed items aren't account mail and have nobody to reply to. */}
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

/** A shield beside the sender's address when the message's signature is valid; the tooltip names the signer. */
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
