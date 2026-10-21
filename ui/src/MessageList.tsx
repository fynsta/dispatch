import { Check, Star } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { displayName, type Summary } from './api'

type Props = {
  messages: Summary[]
  index: number
  accountLabel?: (accountId: string) => string
  loading: boolean
  hasMore: boolean
  empty: string
  onOpen: (index: number) => void
  onMore: () => void
  onDone: (message: Summary) => void
  onStar: (message: Summary) => void
}

export function MessageList({ messages, index, accountLabel, loading, hasMore, empty, onOpen, onMore, onDone, onStar }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  // Scrolling near the end loads the next older page.
  useEffect(() => {
    if (!end.current || !hasMore) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && onMore(), { rootMargin: '400px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [hasMore, onMore])

  if (!messages.length) return <div className="empty">{loading ? <span className="spinner" /> : empty}</div>

  return (
    <div className="list" ref={list}>
      {messages.map((m, i) => (
        <div key={m.id} className={`row${m.seen ? '' : ' unread'}`} data-selected={i === index || undefined} onClick={() => onOpen(i)}>
          <span className="dot" />
          <span className="sender">{displayName(m.from)}</span>
          <span className="line">
            <span className="subject">{m.subject || '(no subject)'}</span>
            <span className="snippet">{m.snippet}</span>
          </span>
          {accountLabel && <span className="tag">{accountLabel(m.accountId)}</span>}
          {m.starred && <Star className="star" size={13} />}
          <span className="date">{shortDate(m.date)}</span>
          <span className="quick" onClick={(e) => e.stopPropagation()}>
            <button title="Star  S" onClick={() => onStar(m)}>
              <Star size={15} className={m.starred ? 'star' : undefined} />
            </button>
            <button title="Done  E" onClick={() => onDone(m)}>
              <Check size={15} />
            </button>
          </span>
        </div>
      ))}
      <div ref={end} className="end">{hasMore && <span className="spinner" />}</div>
    </div>
  )
}

/** Time for today, day and month for this year, the date before. */
export function shortDate(iso: string) {
  const date = new Date(iso)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'numeric', year: '2-digit' })
}
