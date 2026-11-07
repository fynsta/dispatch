import { CalendarDays, Check, CircleCheck, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { t, tx } from '../i18n'
import { useListKeys } from '../listKeys'
import { dueText } from '../tasks/tasks'
import { useCalled } from '../useCalled'
import type { Summary } from '../../../server/api/mail.js'
import type { TaskSuggestion } from '../../../server/api/ai.js'

const ARROW_OF: Record<string, string> = { j: 'ArrowDown', k: 'ArrowUp' }

/**
 * ⌘J → Suggest tasks: tasks the AI finds in the conversation. ↑/↓ move, ↵ creates the picked task linked to the
 * conversation, Tab opens it in the new-task line for editing first, Esc closes.
 */
export function SuggestedTasks({ items, subject, onMake, onEdit, onClose }: { items: Summary[]; subject: string; onMake: (s: TaskSuggestion) => Promise<void>; onEdit: (s: TaskSuggestion) => void; onClose: () => void }) {
  const [suggestions, setSuggestions] = useState<TaskSuggestion[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState(0)
  const [made, setMade] = useState<Set<number>>(new Set())
  const panel = useRef<HTMLElement>(null)

  useCalled('POST /api/ai/tasks', [{ items, subject }], [], ({ suggestions }) => setSuggestions(suggestions), { failed: (e) => setError(e.message) })
  useEffect(() => panel.current?.focus(), [])

  async function make(i: number) {
    const s = suggestions?.[i]
    if (!s || made.has(i)) return
    try {
      await onMake(s)
      setMade((m) => new Set([...m, i]))
      setPicked((p) => Math.min(p + 1, (suggestions?.length ?? 1) - 1))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const move = useListKeys({ count: suggestions?.length ?? 0, index: picked, onIndex: setPicked })

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') make(picked)
    else if (e.key === 'Tab' && suggestions?.[picked]) onEdit(suggestions[picked])
    else if (e.key === 'Escape') onClose()
    else if (!move({ key: ARROW_OF[e.key] ?? e.key })) return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <section className="ai-panel ai-tasks" aria-label={t('Suggested tasks')} tabIndex={-1} ref={panel} onKeyDown={onKeyDown}>
      <p className="ai-answer">
        <Sparkles size={14} />
        {error ? <span className="error">{error}</span> : !suggestions ? <span className="muted">{t('Looking for what this asks of you…')}</span> : suggestions.length ? t('What this conversation asks of you:') : t('Nothing here asks anything of you.')}
      </p>
      {suggestions && suggestions.length > 0 && (
        <div className="suggested" role="listbox" aria-label={t('Tasks to make')}>
          {suggestions.map((s, i) => (
            <div key={i} role="option" aria-selected={i === picked} className="suggested-task" data-selected={i === picked || undefined} data-made={made.has(i) || undefined} onMouseEnter={() => setPicked(i)} onClick={() => make(i)}>
              {made.has(i) ? <Check size={14} className="made" aria-label={t('Made')} /> : <CircleCheck size={14} />}
              <span className="suggested-title">{s.title}</span>
              {s.due && (
                <span className="muted small">
                  <CalendarDays size={12} /> {dueText(s.due, new Date(), { full: true })}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="write-bar">
        <span className="muted small">
          {tx('{enter} makes it, linked to this conversation · {tab} changes it first · {esc} closes', { enter: <kbd key="e">↵</kbd>, tab: <kbd key="t">Tab</kbd>, esc: <kbd key="x">Esc</kbd> })}
        </span>
      </div>
    </section>
  )
}
