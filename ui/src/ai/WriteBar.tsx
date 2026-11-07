import { Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { DictationStrip, useSpokenLine } from '../voice/Dictation'
import { t, tx } from '../i18n'
import { composingKey, shown } from '../keys'
import type { VoiceState } from '../../../server/api/voice.js'
import { phrase } from '../../../server/text/i18n.ts'

/** What Write with AI does, chosen from the draft's state: write new text, write a reply, rewrite everything, or rewrite the selection. */
export type WriteMode = 'new' | 'reply' | 'rewrite' | 'selection'

const PROMPTS: Record<WriteMode, string> = {
  new: phrase('What should it say?'),
  reply: phrase('What should the reply say? ↵ alone drafts one.'),
  rewrite: phrase('How should it change? ↵ alone fixes spelling.'),
  selection: phrase('How should the selection change? ↵ alone fixes spelling.'),
}

/** Quick rewrite instructions on ⌘1 to ⌘4: sent to the model in English, shown in the app's language. */
export const QUICK = [phrase('Shorter'), phrase('Longer'), phrase('Friendlier'), phrase('More formal')]

/**
 * The line above the composer text for Write with AI: ↵ submits the instruction, ⌘1–⌘4 submit a quick rewrite
 * instruction, Esc stops a running request (keeping the text so far) or else closes the bar.
 */
export function WriteBar({ mode, running, error, onAsk, onClose, voice, tidying = false }: { mode: WriteMode; running: boolean; error: string | null; onAsk: (instruction: string) => void; onClose: () => void; voice?: VoiceState; tidying?: boolean }) {
  const [instruction, setInstruction] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const rewriting = mode === 'rewrite' || mode === 'selection'
  // ⌘D dictates the instruction; releasing it after holding submits.
  const dictation = useSpokenLine({ voice, value: instruction, setValue: setInstruction, onAsk: (said) => !running && onAsk(said) })

  useEffect(() => field.current?.focus(), [])

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (composingKey(e)) return
    const quick = rewriting && (e.metaKey || e.ctrlKey) ? QUICK[Number(e.key) - 1] : undefined
    if (dictation.key(e)) return e.preventDefault(), e.stopPropagation()
    if (dictation.phase !== 'idle' && e.key === 'Escape') dictation.stop()
    else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !running) onAsk(instruction)
    else if (quick && !running) onAsk(quick)
    else if (e.key === 'Escape') onClose()
    // Other keys, such as ⌘↵, fall through to the composer.
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="write-bar" role="group" aria-label={t('Write with AI')} aria-busy={running || undefined}>
      <Sparkles size={15} />
      <input ref={field} value={instruction} onChange={(e) => setInstruction(e.target.value)} onKeyDown={onKeyDown} placeholder={tidying ? t('Tidying up what you dictated') : t(PROMPTS[mode])} aria-label={t(PROMPTS[mode])} readOnly={running} />
      {running ? (
        <span className="muted small">
          {tx('Writing… {key} stops', { key: <kbd key="key">Esc</kbd> })}
        </span>
      ) : (
        rewriting &&
        !instruction && (
          <span className="write-quick">
            {QUICK.map((q, i) => (
              <button key={q} className="ghost small" onMouseDown={(e) => e.preventDefault()} onClick={() => onAsk(q)} title={shown(`⌘${i + 1}`)}>
                {t(q)}
              </button>
            ))}
          </span>
        )
      )}
      {error && <span className="error small">{error}</span>}
      <DictationStrip d={dictation} voice={voice} onVoice={() => {}} />
    </div>
  )
}
