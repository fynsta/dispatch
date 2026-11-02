import { CalendarDays, Sparkles } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { apiStream, type Found, type VoiceState } from '../api'
import { msOf } from '../calendar/calendar'
import { DictationStrip, useSpokenLine } from '../voice/Dictation'
import { locale, t, tn, tx } from '../i18n'
import { composingKey } from '../keys'
import { computer } from '../platform'

/** Renders one answer line: **bold** and `code` formatted, [1]-style citations as buttons that open that message. */
function Cited({ text, count, onCite }: { text: string; count: number; onCite: (n: number) => void }) {
  return (
    <>
      {/* Streamed bold without its closing ** already renders bold. */}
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

/** Renders model Markdown: paragraphs and lists, with headings shown as bold lines; each line goes through `Cited`. */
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

/** Status text while the answer is being written: counts the messages being read, or the events when there is no mail. */
function reading(sources: Found[]) {
  const messages = sources.filter((s) => 'summary' in s).length
  return messages ? tn(messages, 'Reading {n} message…', 'Reading {n} messages…') : tn(sources.length, 'Reading {n} event…', 'Reading {n} events…')
}

/** Renders search queries as `code`, separated by dots. */
const searchList = (queries: string[]) =>
  queries.map((q, i) => (
    <code key={q}>
      {i ? ' · ' : ''}
      {q}
    </code>
  ))

/**
 * ⌘J from the list: asks a question of all mail, answered from the searches it runs, with the sources below numbered
 * to match the citations. ↑/↓ move through them, ↵ or a click on a source or its number opens it.
 */
export function AskMail({ onOpen, onClose, voice }: { onOpen: (found: Found) => void; onClose: () => void; voice?: VoiceState }) {
  const [question, setQuestion] = useState('')
  const [asked, setAsked] = useState('')
  const [answer, setAnswer] = useState('')
  const [queries, setQueries] = useState<string[] | null>(null)
  // Follow-up searches run for leads found in the mail it read.
  const [followed, setFollowed] = useState<string[]>([])
  const [sources, setSources] = useState<Found[]>([])
  const [picked, setPicked] = useState(-1)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stopper = useRef<AbortController | null>(null)

  useEffect(() => () => stopper.current?.abort(), [])
  const dictation = useSpokenLine({ voice, value: question, setValue: (said) => (setQuestion(said), setPicked(-1)), onAsk: (said) => ask(said) })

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
    if (dictation.key(e)) return e.preventDefault(), e.stopPropagation()
    if (dictation.phase !== 'idle' && e.key === 'Escape') dictation.stop()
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
        <DictationStrip d={dictation} voice={voice} onVoice={() => {}} />
        <div className="palette-list">
          {!asked && <div className="palette-item muted">{computer(t('Your question becomes searches of the mail and calendars on this Mac; only what they find goes to the model.'))}</div>}
          {asked && queries === null && !error && (
            <div className="palette-item muted">
              <span className="spinner inline" /> {t('Searching…')}
            </div>
          )}
          {queries && (
            <div className="palette-item muted small">
              {/* A single span keeps the row's flex gap from splitting the text and queries. */}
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
