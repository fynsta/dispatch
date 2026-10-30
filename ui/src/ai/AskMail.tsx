import { CalendarDays, Sparkles } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { apiStream, type Found, type VoiceState } from '../api'
import { msOf } from '../calendar/calendar'
import { DictationStrip, useSpokenLine } from '../voice/Dictation'
import { locale, t, tn, tx } from '../i18n'
import { composingKey } from '../keys'
import { computer } from '../platform'

/** A line of an answer, its **bold** and `code` as they format, and the [1]s it names messages by as buttons that open them. */
function Cited({ text, count, onCite }: { text: string; count: number; onCite: (n: number) => void }) {
  return (
    <>
      {/* Bold still being written, its closing ** yet to come, is bold already. */}
      {text.split(/(\[\d+\]|\*\*[^*\n]+(?:\*\*|$)|`[^`\n]+`)/).map((piece, i) => {
        const n = Number(piece.match(/^\[(\d+)\]$/)?.[1])
        if (n >= 1 && n <= count)
          return (
            <button key={i} className="cite" onClick={() => onCite(n - 1)} title={t('Open message {n}', { n })}>
              {n}
            </button>
          )
        if (/^\*\*.+/.test(piece)) return <strong key={i}>{piece.slice(2).replace(/\*\*$/, '')}</strong>
        if (/^`.+`$/.test(piece)) return <code key={i}>{piece.slice(1, -1)}</code>
        return piece
      })}
    </>
  )
}

/** An answer as the Markdown models write it: paragraphs, lists, a heading as a bold line, each line `Cited`. */
function Answer({ text, count, onCite }: { text: string; count: number; onCite: (n: number) => void }) {
  const blocks: { list?: 'ul' | 'ol'; lines: string[] }[] = []
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:([-*•+])|\d+[.)])\s+(.*)$/)
    const list = item ? (item[1] ? 'ul' : 'ol') : undefined
    const last = blocks.at(-1)
    const plain = line.replace(/^#+\s+(.*)$/, '**$1**')
    if (!line.trim()) blocks.push({ lines: [] })
    else if (list) last?.list === list ? last.lines.push(item![2]) : blocks.push({ list, lines: [item![2]] })
    else if (last && !last.list && last.lines.length) last.lines.push(plain)
    else blocks.push({ lines: [plain] })
  }
  return (
    <>
      {blocks
        .filter((b) => b.lines.length)
        .map((b, i) => {
          const List = b.list
          if (List)
            return (
              <List key={i}>
                {b.lines.map((line, j) => (
                  <li key={j}>
                    <Cited text={line} count={count} onCite={onCite} />
                  </li>
                ))}
              </List>
            )
          return (
            <p key={i}>
              {b.lines.map((line, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  <Cited text={line} count={count} onCite={onCite} />
                </Fragment>
              ))}
            </p>
          )
        })}
    </>
  )
}

/** What Ask your mail says while the answer is written: the messages it reads, or the events where it found no mail. */
function reading(sources: Found[]) {
  const messages = sources.filter((s) => 'summary' in s).length
  return messages ? tn(messages, 'Reading {n} message…', 'Reading {n} messages…') : tn(sources.length, 'Reading {n} event…', 'Reading {n} events…')
}

/** Searches, each as code, a dot between them. */
const searchList = (queries: string[]) =>
  queries.map((q, i) => (
    <code key={q}>
      {i ? ' · ' : ''}
      {q}
    </code>
  ))

/**
 * ⌘J from the list: a question to all the mail, answered from what its searches find, with the messages it read below,
 * numbered as the answer names them. ↑ and ↓ go through them and ↵ opens one, or a click on it or on its number.
 */
export function AskMail({ onOpen, onClose, voice }: { onOpen: (found: Found) => void; onClose: () => void; voice?: VoiceState }) {
  const [question, setQuestion] = useState('')
  const [asked, setAsked] = useState('')
  const [answer, setAnswer] = useState('')
  const [queries, setQueries] = useState<string[] | null>(null)
  // The searches made again for what the mail it read points to.
  const [followed, setFollowed] = useState<string[]>([])
  const [sources, setSources] = useState<Found[]>([])
  const [picked, setPicked] = useState(-1)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stopper = useRef<AbortController | null>(null)

  useEffect(() => () => stopper.current?.abort(), [])
  const d = useSpokenLine({ voice, value: question, setValue: (said) => (setQuestion(said), setPicked(-1)), onAsk: (said) => ask(said) })

  async function ask(said = question) {
    stopper.current?.abort()
    const stop = (stopper.current = new AbortController())
    setAsked(said.trim())
    setAnswer('')
    setQueries(null)
    setFollowed([])
    setSources([])
    setPicked(-1)
    setError(null)
    setRunning(true)
    try {
      await apiStream('POST /api/ai/ask', { question: said.trim() }, stop.signal, (text, part) => {
        if (part.sources) (setSources(part.sources), setQueries(part.queries ?? []), setFollowed(part.followed ?? []))
        if (text) setAnswer((a) => a + text)
      })
    } catch (e) {
      if (!stop.signal.aborted) setError((e as Error).message)
    }
    if (!stop.signal.aborted) setRunning(false)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (d.key(e)) return e.preventDefault(), e.stopPropagation()
    if (d.phase !== 'idle' && e.key === 'Escape') d.stop()
    else if (step && sources.length) setPicked((p) => Math.max(-1, Math.min(sources.length - 1, p + step)))
    else if (e.key === 'Enter' && picked >= 0) onOpen(sources[picked])
    else if (e.key === 'Enter' && question.trim() && (question.trim() !== asked || !running)) ask()
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette ask-mail" role="dialog" aria-label={t('Ask your mail')} onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <Sparkles size={16} />
          <input autoFocus value={question} onChange={(e) => (setQuestion(e.target.value), setPicked(-1))} placeholder={t('Ask your mail: when does my lease end?')} aria-label={t('Ask your mail')} />
        </label>
        <DictationStrip d={d} voice={voice} onVoice={() => {}} />
        <div className="palette-list">
          {!asked && <div className="palette-item muted">{computer(t('Your question becomes searches of the mail and calendars on this Mac; only what they find goes to the model.'))}</div>}
          {asked && queries === null && !error && (
            <div className="palette-item muted">
              <span className="spinner inline" /> {t('Searching…')}
            </div>
          )}
          {queries && (
            <div className="palette-item muted small">
              {/* One span, so the row's flex gap doesn't come between its words and searches. */}
              <span>{followed.length ? tx('Searched for {queries}, then {followed}', { queries: searchList(queries), followed: searchList(followed) }) : tx('Searched for {queries}', { queries: searchList(queries) })}</span>
            </div>
          )}
          {queries && !sources.length && !running && !error && <div className="palette-item">{t('Nothing in your mail matched.')}</div>}
          {(answer || (running && sources.length > 0)) && (
            <div className="ask-answer" aria-busy={running || undefined}>
              {answer ? <Answer text={answer} count={sources.length} onCite={(i) => onOpen(sources[i])} /> : <p className="muted">{reading(sources)}</p>}
            </div>
          )}
          {error && (
            <div className="palette-item danger" role="alert">
              {error}
            </div>
          )}
          {sources.map((s, i) => (
            <button key={'event' in s ? s.event.id : s.summary.id} className="palette-item ask-source" aria-selected={i === picked} data-selected={i === picked || undefined} onMouseEnter={() => setPicked(i)} onClick={() => onOpen(s)}>
              <span className="ask-number">{i + 1}</span>
              {'event' in s ? (
                <>
                  <strong>
                    <CalendarDays size={14} aria-label={t('Event')} />
                  </strong>
                  <span className="ask-subject">{s.event.summary || t('Untitled event')}</span>
                  <time className="muted small">{new Date(msOf(s.event.start)).toLocaleDateString(locale(), { dateStyle: 'medium' })}</time>
                </>
              ) : (
                <>
                  <strong>{s.summary.from.name || s.summary.from.address}</strong>
                  <span className="ask-subject">{s.summary.subject || t('(no subject)')}</span>
                  <time className="muted small">{new Date(s.summary.date).toLocaleDateString(locale(), { dateStyle: 'medium' })}</time>
                </>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
