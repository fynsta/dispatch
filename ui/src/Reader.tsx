import { ArrowLeft, Bell, BellOff, Check, Clock, Eye, FolderInput, Forward, ImageOff, MailOpen, MailX, Moon, Paperclip, Reply, ReplyAll, ShieldAlert, Star, Sun, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { attachmentUrl, displayName, pictureUrl, type Account, type Message, type Person, type Summary } from './api'
import type { Bodies } from './bodies'
import { darken } from './dark'
import type { ReplyKind } from './drafts'
import { InviteCard } from './Invite'
import { shortDate } from './MessageList'
import type { Thread } from './threads'

/** What the app asks of the reader: to take the keys it knows, and which message they are on. */
export type ReaderControl = { key: (e: KeyboardEvent) => boolean; focused: () => Summary | undefined }

type Props = {
  thread: Thread
  /** The whole conversation, oldest first, once it has been looked up; until then the thread's own messages. */
  conversation: Summary[] | null
  account?: Account
  /** Where message bodies come from, at once for those fetched ahead. */
  bodies: Bodies
  position: number
  total: number
  title: string
  imagesFrom: string[]
  spamLabel: string
  muted?: boolean
  control?: RefObject<ReaderControl | null>
  onBack: () => void
  onLoaded: (summary: Summary, message: Message) => void
  onTrust: (address: string) => void
  onDone: () => void
  onSnooze: () => void
  onUnsubscribe: () => void
  onTrash: () => void
  onStar: () => void
  onUnread: () => void
  onSpam: () => void
  onMove: () => void
  onMute?: () => void
  onReply: (kind: ReplyKind) => void
  /** Shows an attachment in Quick Look, where the Mac app offers it. */
  onQuickLook?: (summary: Summary, index: number) => void
}

export function Reader({ thread, conversation, account, bodies, position, total, title, imagesFrom, spamLabel, muted, control, onBack, onLoaded, onTrust, onQuickLook, ...actions }: Props) {
  const list = conversation ?? thread.messages
  // Unread messages and the newest one start open; the others show as a line each, opened by a click.
  const unread = useRef(new Set(thread.messages.filter((m) => !m.seen).map((m) => m.id)))
  const [toggled, setToggled] = useState(new Map<string, boolean>())
  const isOpen = (m: Summary) => toggled.get(m.id) ?? (unread.current.has(m.id) || m === list.at(-1))
  // N and P go from message to message, starting at the first unread one, or else the newest.
  const [focusId, setFocusId] = useState(() => thread.messages.find((m) => !m.seen)?.id ?? null)
  const found = list.findIndex((m) => m.id === focusId)
  const focused = found >= 0 ? found : list.length - 1
  const root = useRef<HTMLDivElement>(null)
  const scrollTo = useRef<string | null>(null)
  const toggle = (m: Summary) => (setToggled((t) => new Map(t).set(m.id, !isOpen(m))), setFocusId(m.id))

  function go(delta: number) {
    const next = list[Math.max(0, Math.min(list.length - 1, focused + delta))]
    setFocusId(next.id)
    setToggled((t) => new Map(t).set(next.id, true))
    scrollTo.current = next.id
  }

  /** O: opens every message, or with all of them open folds all but the one N and P are on. */
  function openAll() {
    const all = list.every(isOpen)
    setToggled(new Map(list.map((m, i) => [m.id, !all || i === focused])))
  }

  if (control) control.current = {
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return false
      if (e.key === 'n' || e.key === 'p') go(e.key === 'n' ? 1 : -1)
      else if (e.key === 'o') openAll()
      // Space pages through the conversation, ⇧Space back.
      else if (e.key === ' ') root.current?.parentElement?.scrollBy({ top: (e.shiftKey ? -0.85 : 0.85) * root.current.parentElement.clientHeight, behavior: 'smooth' })
      else return false
      return true
    },
    focused: () => list[focused],
  }

  useEffect(() => {
    const id = scrollTo.current
    if (!id) return
    scrollTo.current = null
    root.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [focusId, toggled])

  // Unsubscribe shows once a message that came through a list has loaded.
  const [fromList, setFromList] = useState(false)
  const loaded: Props['onLoaded'] = (summary, message) => {
    if (message.unsubscribe) setFromList(true)
    onLoaded(summary, message)
  }

  const own = (p: Person) => p.address?.toLowerCase() === account?.email.toLowerCase()
  const replyTo = list.findLast((m) => !m.draft && !own(m.from)) ?? list.at(-1)!

  return (
    <div className="reader" ref={root}>
      <div className="bar">
        <button className="back" onClick={onBack} title="Back  U">
          <ArrowLeft size={16} /> {title}
        </button>
        <span className="muted">
          {position} of {total}
        </span>
        <span className="spacer" />
        <Action icon={<Reply size={16} />} label="Reply" keys="R" onClick={() => actions.onReply('reply')} />
        <Action icon={<ReplyAll size={16} />} label="Reply all" keys="A" onClick={() => actions.onReply('all')} />
        <Action icon={<Forward size={16} />} label="Forward" keys="F" onClick={() => actions.onReply('forward')} />
        <span className="divider" />
        <Action icon={<Check size={16} />} label="Done" keys="E" onClick={actions.onDone} />
        <Action icon={<Clock size={16} />} label="Snooze" keys="H" onClick={actions.onSnooze} />
        <Action icon={<Star size={16} className={thread.starred ? 'star' : undefined} />} label="Star" keys="S" onClick={actions.onStar} />
        <Action icon={<MailOpen size={16} />} label="Mark unread" keys="⇧U" onClick={actions.onUnread} />
        <Action icon={<FolderInput size={16} />} label="Move to folder" keys="V" onClick={actions.onMove} />
        {actions.onMute && <Action icon={muted ? <Bell size={16} /> : <BellOff size={16} />} label={muted ? 'Unmute' : 'Mute'} keys="⇧M" onClick={actions.onMute} />}
        {fromList && <Action icon={<MailX size={16} />} label="Unsubscribe" keys="⌘U" onClick={actions.onUnsubscribe} />}
        <Action icon={<ShieldAlert size={16} />} label={spamLabel} keys="!" onClick={actions.onSpam} />
        <Action icon={<Trash2 size={16} />} label="Delete" keys="#" onClick={actions.onTrash} />
      </div>
      <article className="page">
        <h1>
          {thread.subject || '(no subject)'}
          {muted && <span className="tag">Muted</span>}
        </h1>
        <div className="conversation">
          {list.map((m, i) => {
            // The marker for N and P shows where there is more than one message to go between.
            const marks = { 'data-id': m.id, 'data-focused': (list.length > 1 && i === focused) || undefined }
            return isOpen(m) ? (
              <section key={m.id} className="message" {...marks}>
                <div className="meta" onClick={list.length > 1 ? () => toggle(m) : undefined} data-toggles={list.length > 1 || undefined}>
                  <Avatar person={m.from} />
                  <div className="who">
                    <div>
                      <strong>{own(m.from) ? 'Me' : displayName(m.from)}</strong> <span className="muted">{m.from.address}</span>
                      {m.draft && <span className="draft-tag">Draft</span>}
                    </div>
                    <div className="muted small">to {m.to.map(displayName).join(', ') || 'undisclosed recipients'}</div>
                  </div>
                  <time className="muted small">{new Date(m.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
                </div>
                <MessageBody summary={m} bodies={bodies} imagesFrom={imagesFrom} isOwn={own} onLoaded={loaded} onTrust={onTrust} onQuickLook={onQuickLook} />
              </section>
            ) : (
              <button key={m.id} className="message folded" onClick={() => toggle(m)} {...marks}>
                <Avatar person={m.from} small />
                <strong>{own(m.from) ? 'Me' : displayName(m.from)}</strong>
                <span className="snippet">{m.draft ? 'Draft' : m.snippet}</span>
                <time className="muted small">{shortDate(m.date)}</time>
              </button>
            )
          })}
        </div>
        <button className="reply-hint" onClick={() => actions.onReply('reply')}>
          Reply to {own(replyTo.from) ? displayName(replyTo.to[0] ?? {}) : displayName(replyTo.from)} … <kbd>R</kbd>
        </button>
      </article>
    </div>
  )
}

/** One message's body and attachments, shown at once where it was fetched ahead, else fetched as it opens. */
function MessageBody({
  summary,
  bodies,
  imagesFrom,
  isOwn,
  onLoaded,
  onTrust,
  onQuickLook,
}: {
  summary: Summary
  bodies: Bodies
  imagesFrom: string[]
  isOwn: (p: Person) => boolean
  onLoaded: Props['onLoaded']
  onTrust: Props['onTrust']
  onQuickLook: Props['onQuickLook']
}) {
  const [message, setMessage] = useState<Message | null>(() => bodies.ready(summary) ?? null)
  const [error, setError] = useState<string | null>(null)
  const [showImages, setShowImages] = useState(false)
  const dark = useDarkScheme()
  // In the dark scheme HTML mail shows in dark colours, or as it was sent, when its own look is wanted.
  const [original, setOriginal] = useState(false)

  useEffect(() => {
    let current = true
    bodies
      .get(summary)
      .then((m) => current && (setMessage(m), onLoaded(summary, m)))
      .catch((e) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [summary.id])

  if (error) return <div className="error">{error}</div>
  if (!message)
    return (
      <div className="empty small-empty">
        <span className="spinner" />
      </div>
    )
  const sender = message.from.address?.toLowerCase() ?? ''
  const trusted = showImages || imagesFrom.includes(sender)
  return (
    <>
      {message.invite && <InviteCard invite={message.invite} summary={summary} isOwn={isOwn} />}
      {message.html && !trusted && hasRemoteContent(message.html) && (
        <div className="images-off">
          <ImageOff size={15} />
          <span>Images are off, so the sender can't see that you opened this.</span>
          <span className="spacer" />
          <button className="link" onClick={() => setShowImages(true)}>
            Show images
          </button>
          {sender && (
            <button className="link" onClick={() => onTrust(sender)}>
              Always from {sender}
            </button>
          )}
        </div>
      )}
      {message.html ? (
        <div className="mail-frame">
          <MailFrame html={message.html} remote={trusted} dark={dark && !original} />
          {dark && (
            <button className="colours" title={original ? 'Dark colors' : 'Original colors'} aria-label={original ? 'Dark colors' : 'Original colors'} onClick={() => setOriginal(!original)}>
              {original ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          )}
        </div>
      ) : (
        <div className="plain">{linkify(message.text)}</div>
      )}
      {message.attachments.length > 0 && (
        <div className="files">
          {message.attachments.map((a) => (
            <span key={a.index} className="attachment">
              {/* Space on a file, as in the Finder, shows it in Quick Look. */}
              <a
                className="file"
                href={attachmentUrl(summary, a.index)}
                download={a.filename}
                onKeyDown={(e) => onQuickLook && e.key === ' ' && (e.preventDefault(), e.stopPropagation(), onQuickLook(summary, a.index))}
              >
                <Paperclip size={14} /> {a.filename} <span className="muted">{size(a.size)}</span>
              </a>
              {onQuickLook && (
                <button className="icon" title="Quick Look  Space" aria-label={`Quick Look ${a.filename}`} onClick={() => onQuickLook(summary, a.index)}>
                  <Eye size={14} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </>
  )
}

function Action({ icon, label, keys, onClick }: { icon: ReactNode; label: string; keys: string; onClick: () => void }) {
  return (
    <button className="icon" title={`${label}  ${keys}`} aria-label={label} onClick={onClick}>
      {icon}
    </button>
  )
}

/** The person's initials on their colour, covered by their picture once it has loaded, if they have one. */
export function Avatar({ person, small }: { person: Person; small?: boolean }) {
  const name = displayName(person)
  const initials = name.split(/[\s.@]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
  const hue = [...(person.address ?? name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
  const picture = person.address && pictureUrl(person.address)
  const [loaded, setLoaded] = useState<string>()
  return (
    <span className={small ? 'avatar small' : 'avatar'} style={{ '--hue': hue } as CSSProperties}>
      {initials}
      {picture && <img src={picture} alt="" className={loaded === picture ? 'loaded' : undefined} onLoad={() => setLoaded(picture)} />}
    </span>
  )
}

/** Whether mail would load anything from the web: images, backgrounds, styles or fonts, any of which can tell the sender it was opened. */
const hasRemoteContent = (html: string) =>
  /\b(?:src|srcset|background|poster)\s*=\s*["']?\s*(?:https?:)?\/\/|url\(\s*["']?\s*(?:https?:)?\/\/|<link\b[^>]*\bhref\s*=\s*["']?\s*(?:https?:)?\/\//i.test(html)

/** Whether the app shows in the dark scheme, which follows the system's as it changes. */
export function useDarkScheme() {
  const [scheme] = useState(() => matchMedia('(prefers-color-scheme: dark)'))
  const [dark, setDark] = useState(scheme.matches)
  useEffect(() => {
    const change = () => setDark(scheme.matches)
    scheme.addEventListener('change', change)
    return () => scheme.removeEventListener('change', change)
  }, [scheme])
  return dark
}

// Mail is shown with its own styles in a frame without scripts; links open in a new window, which the app hands to the browser.
// The frame cannot read the app's tokens, so its colours repeat those of styles.css, light and dark.
const frameStyle = (dark: boolean) => {
  const [scheme, ink, page, link, line, muted] = dark
    ? ['dark', '#e6ebee', '#12171b', '#8cadf8', '#283038', '#a3aeb5']
    : ['light', '#192127', '#fff', '#245acb', '#e2e7eb', '#525e66']
  return `<base target="_blank"><style>
  :root { color-scheme: ${scheme}; }
  body { margin: 0; padding: 28px 32px; font: 14px/1.6 -apple-system, "Helvetica Neue", Arial, sans-serif; color: ${ink}; background: ${page}; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  a { color: ${link}; }
  blockquote { margin: 0 0 0 .5em; padding-left: 1em; border-left: 2px solid ${line}; color: ${muted}; }
</style>`
}
// Until images are allowed, the frame loads nothing from the web; what the message carries itself, as data: URIs, still shows.
const NOTHING_REMOTE = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:">`

export function MailFrame({ html, remote, dark }: { html: string; remote: boolean; dark: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(240)
  const page = useMemo(() => (dark ? darken(html) : html), [html, dark])

  /** The mail's height: a page is never shorter than its frame, so mail shorter than the frame is measured by its own box. */
  function measure() {
    const doc = frame.current?.contentDocument
    if (!doc) return
    const own = doc.documentElement.offsetHeight
    setHeight(own < frame.current!.clientHeight ? own : doc.documentElement.scrollHeight)
  }

  function fit() {
    const doc = frame.current?.contentDocument
    if (!doc) return
    measure()
    // Keys typed while the mail has focus still reach the app's shortcuts.
    doc.onkeydown = (e) => window.dispatchEvent(new KeyboardEvent('keydown', e))
    for (const image of doc.images) image.onload = measure
  }

  return (
    <iframe
      ref={frame}
      className="mail"
      title="Message"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={(remote ? '' : NOTHING_REMOTE) + frameStyle(dark) + page}
      style={{ height }}
      onLoad={fit}
    />
  )
}

function linkify(text: string) {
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

const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`)
