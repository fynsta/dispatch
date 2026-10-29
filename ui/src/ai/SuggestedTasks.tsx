import { CalendarDays, Check, CircleCheck, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { call, type Summary, type TaskSuggestion } from '../api'
import { locale, t, tx } from '../i18n'

/**
 * ⌘J → Suggest tasks: what the conversation asks of the user, as the AI lists it, each a line to make into a task linked
 * to the conversation. ↑ and ↓ go through them, ↵ makes the one picked, Tab opens it in the line that makes a task first,
 * to change it; Esc closes.
 */
export function SuggestedTasks({ items, subject, onMake, onEdit, onClose }: { items: Summary[]; subject: string; onMake: (s: TaskSuggestion) => Promise<void>; onEdit: (s: TaskSuggestion) => void; onClose: () => void }) {
  const [suggestions, setSuggestions] = useState<TaskSuggestion[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState(0)
  const [made, setMade] = useState<Set<number>>(new Set())
  const panel = useRef<HTMLElement>(null)

  useEffect(() => {
    let current = true
    call('POST /api/ai/tasks', { items, subject })
      .then(({ suggestions }) => current && setSuggestions(suggestions))
      .catch((e) => current && setError(e.message))
    panel.current?.focus()
    return () => {
      current = false
    }
  }, [])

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

  function onKeyDown(e: KeyboardEvent) {
    const count = suggestions?.length ?? 0
    if (e.key === 'ArrowDown' || e.key === 'j') setPicked((p) => Math.min(p + 1, Math.max(count - 1, 0)))
    else if (e.key === 'ArrowUp' || e.key === 'k') setPicked((p) => Math.max(p - 1, 0))
    else if (e.key === 'Enter') make(picked)
    else if (e.key === 'Tab' && suggestions?.[picked]) onEdit(suggestions[picked])
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const when = (due: string) =>
    new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', ...(due.length > 10 && { hour: 'numeric', minute: '2-digit' }) }).format(new Date(due.length > 10 ? due : `${due}T00:00:00`))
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
                  <CalendarDays size={12} /> {when(s.due)}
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
