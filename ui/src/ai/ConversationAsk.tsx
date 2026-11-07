import { CircleCheck, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { apiStream } from '../api'
import { DictationStrip, useSpokenLine } from '../voice/Dictation'
import { t, tx } from '../i18n'
import { composingKey } from '../keys'
import type { Summary } from '../../../server/api/mail.js'
import type { VoiceState } from '../../../server/api/voice.js'

type Exchange = { question: string; answer: string; running: boolean; error: string | null; kept?: boolean }

/**
 * ⌘J while reading: a panel at the top of the conversation with its summary (topic, status, what is asked of the user)
 * and a line for follow-up questions, each answer kept above the next. Esc in the line, or ⌘J, closes it.
 */
export function ConversationAsk({ items, subject, onTasks, onClose, voice }: { items: Summary[]; subject: string; onTasks?: () => void; onClose: () => void; voice?: VoiceState }) {
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const [question, setQuestion] = useState('')
  const stopper = useRef<AbortController | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const running = exchanges.some((e) => e.running)
  const dictation = useSpokenLine({ voice, value: question, setValue: setQuestion, onAsk: (said) => !running && (ask(said.trim()), setQuestion('')) })

  async function ask(asked: string) {
    // Earlier exchanges go along as context; the initial summary counts as the answer to "Summarize the conversation."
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

  // Opening the panel requests the summary, which returns immediately when one is cached.
  useEffect(() => {
    ask('')
    field.current?.focus()
    return () => stopper.current?.abort()
  }, [])

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (composingKey(e)) return
    if (dictation.key(e)) return e.preventDefault(), e.stopPropagation()
    if (dictation.phase !== 'idle' && e.key === 'Escape') dictation.stop()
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
        <DictationStrip d={dictation} voice={voice} onVoice={() => {}} />
      </div>
    </section>
  )
}
