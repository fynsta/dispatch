import { Sparkles } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { apiStream } from '../api'
import { DictationStrip, useSpokenLine } from '../voice/Dictation'
import { t, tn, tx } from '../i18n'
import { threadsOf } from '../mail/threads'
import { eventEntry, mailEntry, personEntry, taskEntry, type Entry } from '../list/entries'
import { EntryLine, type EntryContext } from '../list/EntryRow'
import { PaletteFrame } from '../components/Palette'
import { useListKeys } from '../listKeys'
import { computer } from '../platform'
import type { AskFound } from '../../../server/api/ai.js'
import type { VoiceState } from '../../../server/api/voice.js'

function Cited({ text, count, onCite }: { text: string; count: number; onCite: (n: number) => void }) {
  return (
    <>
      {text.split(/(\[\d+\]|\*\*[^*\n]+(?:\*\*|$)|`[^`\n]+`)/).map((piece, i) => {
        const n = Number(piece.match(/^\[(\d+)\]$/)?.[1])
        if (n >= 1 && n <= count)
          return (
            <button key={i} className="cite" onClick={() => onCite(n - 1)} title={t('Open result {n}', { n })}>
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

const reading = (sources: AskFound[]) => tn(sources.length, 'Reading {n} result…', 'Reading {n} results…')

const entryOf = (found: AskFound): Entry =>
  'summary' in found ? mailEntry(threadsOf([found.summary])[0]) : 'event' in found ? eventEntry(found.event) : 'task' in found ? taskEntry(found.task) : personEntry(found.person)

export function AskMail({ context, onOpen, onSearch, onClose, voice }: { context: EntryContext; onOpen: (entry: Entry) => void; onSearch: (query: string) => void; onClose: () => void; voice?: VoiceState }) {
  const searchList = (queries: string[]) =>
    queries.map((q, i) => (
      <Fragment key={q}>
        {i ? ' · ' : ''}
        <button className="ask-query" title={t('Show the results')} onClick={() => onSearch(q)}>
          {q}
        </button>
      </Fragment>
    ))
  const [question, setQuestion] = useState('')
  const [asked, setAsked] = useState('')
  const [answer, setAnswer] = useState('')
  const [queries, setQueries] = useState<string[] | null>(null)
  const [followed, setFollowed] = useState<string[]>([])
  const [sources, setSources] = useState<AskFound[]>([])
  const entries = useMemo(() => sources.map(entryOf), [sources])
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

  const move = useListKeys({ count: sources.length, index: picked, onIndex: setPicked, field: true })

  function onKey(e: KeyboardEvent) {
    if (dictation.key(e)) return true
    if (e.key === 'Enter' && picked >= 0) onOpen(entries[picked])
    else if (e.key === 'Enter' && question.trim() && (question.trim() !== asked || !running)) ask()
    else return false
    return true
  }

  return (
    <PaletteFrame
      className="ask-mail"
      label={t('Ask your mail')}
      icon={<Sparkles size={16} />}
      field={{ value: question, onChange: (e) => (setQuestion(e.target.value), setPicked(-1)), placeholder: t('Ask your mail: when does my lease end?') }}
      move={move}
      onKey={onKey}
      onClose={onClose}
    >
      <DictationStrip d={dictation} voice={voice} onVoice={() => {}} />
      <div className="palette-list">
        {!asked && <div className="palette-item muted">{computer(t('Your question becomes searches of the mail, calendars, tasks and contacts on this Mac; only what they find goes to the model.'))}</div>}
        {asked && queries === null && !error && (
          <div className="palette-item muted">
            <span className="spinner inline" /> {t('Searching…')}
          </div>
        )}
        {queries && (
          <div className="palette-item muted small">
            <span>{followed.length ? tx('Searched for {queries}, then {followed}', { queries: searchList(queries), followed: searchList(followed) }) : tx('Searched for {queries}', { queries: searchList(queries) })}</span>
          </div>
        )}
        {queries && !sources.length && !running && !error && <div className="palette-item">{t('Nothing in your mail matched.')}</div>}
        {(answer || (running && sources.length > 0)) && (
          <div className="ask-answer" aria-busy={running || undefined}>
            {answer ? <Answer text={answer} count={entries.length} onCite={(i) => onOpen(entries[i])} /> : <p className="muted">{reading(sources)}</p>}
          </div>
        )}
        {error && (
          <div className="palette-item danger" role="alert">
            {error}
          </div>
        )}
        {entries.map((entry, i) => (
          <button key={entry.id} className="palette-item ask-source" aria-selected={i === picked} data-selected={i === picked || undefined} onMouseMove={() => i !== picked && setPicked(i)} onClick={() => onOpen(entry)}>
            <span className="ask-number">{i + 1}</span>
            <EntryLine entry={entry} context={context} />
          </button>
        ))}
      </div>
    </PaletteFrame>
  )
}
