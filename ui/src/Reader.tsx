import { ArrowLeft, Check, Forward, MailOpen, Paperclip, Reply, ReplyAll, Star, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { api, attachmentUrl, displayName, query, type Message, type Person, type Summary } from './api'
import type { ReplyKind } from './drafts'

type Props = {
  summary: Summary
  position: number
  total: number
  title: string
  onBack: () => void
  onLoaded: (message: Message) => void
  onDone: () => void
  onTrash: () => void
  onStar: () => void
  onUnread: () => void
  onReply: (kind: ReplyKind) => void
}

export function Reader({ summary, position, total, title, onBack, onLoaded, onDone, onTrash, onStar, onUnread, onReply }: Props) {
  const [message, setMessage] = useState<Message | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    setMessage(null)
    setError(null)
    api<Message>(`message?${query({ account: summary.accountId, folder: summary.folder, uid: summary.uid })}`)
      .then((m) => current && (setMessage(m), onLoaded(m)))
      .catch((e) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [summary.id])

  const recipients = message ? [...message.to, ...message.cc] : summary.to
  return (
    <div className="reader">
      <div className="bar">
        <button className="back" onClick={onBack} title="Back  U">
          <ArrowLeft size={16} /> {title}
        </button>
        <span className="muted">
          {position} of {total}
        </span>
        <span className="spacer" />
        <Action icon={<Reply size={16} />} label="Reply" keys="R" onClick={() => onReply('reply')} />
        <Action icon={<ReplyAll size={16} />} label="Reply all" keys="A" onClick={() => onReply('all')} />
        <Action icon={<Forward size={16} />} label="Forward" keys="F" onClick={() => onReply('forward')} />
        <span className="divider" />
        <Action icon={<Check size={16} />} label="Done" keys="E" onClick={onDone} />
        <Action icon={<Star size={16} className={summary.starred ? 'star' : undefined} />} label="Star" keys="S" onClick={onStar} />
        <Action icon={<MailOpen size={16} />} label="Mark unread" keys="⇧U" onClick={onUnread} />
        <Action icon={<Trash2 size={16} />} label="Delete" keys="#" onClick={onTrash} />
      </div>
      <article className="page">
        <h1>{summary.subject || '(no subject)'}</h1>
        <div className="meta">
          <Avatar person={message?.from ?? summary.from} />
          <div className="who">
            <div>
              <strong>{displayName(message?.from ?? summary.from)}</strong>{' '}
              <span className="muted">{(message?.from ?? summary.from).address}</span>
            </div>
            <div className="muted small">to {recipients.map(displayName).join(', ') || 'undisclosed recipients'}</div>
          </div>
          <time className="muted small">{new Date(summary.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
        </div>
        {error ? (
          <div className="error">{error}</div>
        ) : !message ? (
          <div className="empty small-empty">
            <span className="spinner" />
          </div>
        ) : message.html ? (
          <MailFrame html={message.html} />
        ) : (
          <div className="plain">{linkify(message.text)}</div>
        )}
        {message && message.attachments.length > 0 && (
          <div className="files">
            {message.attachments.map((a) => (
              <a key={a.index} className="file" href={attachmentUrl(summary, a.index)} download={a.filename}>
                <Paperclip size={14} /> {a.filename} <span className="muted">{size(a.size)}</span>
              </a>
            ))}
          </div>
        )}
        {message && (
          <button className="reply-hint" onClick={() => onReply('reply')}>
            Reply to {displayName(message.from)} … <kbd>R</kbd>
          </button>
        )}
      </article>
    </div>
  )
}

function Action({ icon, label, keys, onClick }: { icon: ReactNode; label: string; keys: string; onClick: () => void }) {
  return (
    <button className="icon" title={`${label}  ${keys}`} onClick={onClick}>
      {icon}
    </button>
  )
}

export function Avatar({ person }: { person: Person }) {
  const name = displayName(person)
  const initials = name.split(/[\s.@]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
  const hue = [...(person.address ?? name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
  return (
    <span className="avatar" style={{ '--hue': hue } as CSSProperties}>
      {initials}
    </span>
  )
}

// Mail is shown with its own styles in a frame without scripts; links open in a new window, which the app hands to the browser.
// The frame cannot read the app's tokens, so its colours repeat the light ones from styles.css.
const FRAME_STYLE = `<base target="_blank"><style>
  body { margin: 0; padding: 28px 32px; font: 14px/1.6 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #192127; background: #fff; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  a { color: #245acb; }
  blockquote { margin: 0 0 0 .5em; padding-left: 1em; border-left: 2px solid #e2e7eb; color: #525e66; }
</style>`

function MailFrame({ html }: { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(240)

  function fit() {
    const doc = frame.current?.contentDocument
    if (!doc) return
    setHeight(doc.documentElement.scrollHeight)
    // Keys typed while the mail has focus still reach the app's shortcuts.
    doc.onkeydown = (e) => window.dispatchEvent(new KeyboardEvent('keydown', e))
    for (const image of doc.images) image.onload = () => setHeight(doc.documentElement.scrollHeight)
  }

  return (
    <iframe
      ref={frame}
      className="mail"
      title="Message"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={FRAME_STYLE + html}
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
