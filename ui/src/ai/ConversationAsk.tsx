import { CircleCheck, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { apiStream, type Summary, type VoiceState } from '../api'
import { DictationStrip, useSpokenLine } from '../voice/Dictation'
import { t, tx } from '../i18n'
import { composingKey } from '../keys'

type Exchange = { question: string; answer: string; running: boolean; error: string | null; kept?: boolean }

/**
 * ⌘J while reading: at the top of the conversation, what it is about, where it stands and what is asked of the user, then a
 * line for questions about it, each answer kept above the next. Esc in the line, or ⌘J, closes it.
 */
export function ConversationAsk({ items, subject, onTasks, onClose, voice }: { items: Summary[]; subject: string; onTasks?: () => void; onClose: () => void; voice?: VoiceState }) {
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const [question, setQuestion] = useState('')
  const stopper = useRef<AbortController | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const running = exchanges.some((e) => e.running)
  const d = useSpokenLine({ voice, value: question, setValue: setQuestion, onAsk: (said) => !running && (ask(said.trim()), setQuestion('')) })

  async function ask(asked: string) {
    // What was said already goes with a question, the summary as the answer to asking for one.
    const before = exchanges.filter((e) => e.answer && !e.error).map(({ question, answer }) => ({ question: question || 'Summarize the conversation.', answer }))
    const at = exchanges.length
    const stop = (stopper.current = new AbortController())
    const change = (fields: Partial<Exchange>) => setExchanges((list) => list.map((e, i) => (i === at ? { ...e, ...fields } : e)))
    setExchanges((list) => [...list, { question: asked, answer: '', running: true, error: null }])
    try {
      await apiStream('POST /api/ai/summary', { items, subject, question: asked, before }, stop.signal, (text, part) =>
        setExchanges((list) => list.map((e, i) => (i === at ? { ...e, answer: e.answer + text, kept: part.kept || e.kept } : e))),
      )
      change({ running: false })
    } catch (e) {
      if (!stop.signal.aborted) change({ running: false, error: (e as Error).message })
    }
  }

  // Opening it asks for the summary, which comes at once where one is kept.
  useEffect(() => {
    ask('')
    field.current?.focus()
    return () => stopper.current?.abort()
  }, [])

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (composingKey(e)) return
    if (d.key(e)) return e.preventDefault(), e.stopPropagation()
    if (d.phase !== 'idle' && e.key === 'Escape') d.stop()
    else if (e.key === 'Enter' && question.trim() && !running) (ask(question.trim()), setQuestion(''))
    else if (e.key === 'Escape') running ? (stopper.current?.abort(), setExchanges((l) => l.map((x) => ({ ...x, running: false })))) : onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <section className="ai-panel" aria-label={t('AI about this conversation')}>
      {exchanges.map((x, i) => (
        <div key={i} className="ai-exchange" aria-busy={x.running || undefined}>
          {x.question && <p className="ai-question">{x.question}</p>}
          <p className="ai-answer">
            {!x.question && <Sparkles size={14} />}
            {x.answer || (x.running ? <span className="muted">{x.question ? t('Thinking…') : t('Summarizing…')}</span> : null)}
          </p>
          {x.error && <p className="error">{x.error}</p>}
        </div>
      ))}
      <div className="write-bar">
        <Sparkles size={15} />
        <input ref={field} value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={onKeyDown} placeholder={t('Ask about this conversation…')} aria-label={t('Ask about this conversation')} />
        {onTasks && (
          <button type="button" className="ghost small" onClick={onTasks}>
            <CircleCheck size={14} /> {t('Suggest tasks')}
          </button>
        )}
        <span className="muted small">
          {running ? tx('{key} stops', { key: <kbd key="key">Esc</kbd> }) : tx('{key} closes', { key: <kbd key="key">Esc</kbd> })}
        </span>
        <DictationStrip d={d} voice={voice} onVoice={() => {}} />
      </div>
    </section>
  )
}
