import { CaseSensitive, ChevronDown, ChevronUp, TextSearch, X } from 'lucide-react'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { t } from '../i18n'
import { composerKey, composingKey } from '../keys'
import { Action } from './Action'

/**
 * ⌘F's bar, in the reader and the composer: what to find, which match of how many, and the way between them. ↵ and ⌘G
 * go to the next match, ⇧↵ and ⇧⌘G to the previous one; Esc closes it. Keys it doesn't take fall through.
 */
export function FindBar({
  field,
  label = t('Find'),
  placeholder,
  query,
  matchCase,
  count,
  at,
  status,
  className,
  onQuery,
  onMatchCase,
  onGo,
  onClose,
  actions,
  children,
}: {
  field: RefObject<HTMLInputElement | null>
  label?: string
  placeholder: string
  query: string
  matchCase: boolean
  count: number
  at: number
  /** Said in place of where the match is, as how many were replaced. */
  status?: string
  className?: string
  onQuery: (query: string) => void
  onMatchCase: (matchCase: boolean) => void
  onGo: (step: 1 | -1) => void
  onClose: () => void
  /** More buttons, before Close. */
  actions?: ReactNode
  /** A row below the field, as the composer's Replace. */
  children?: ReactNode
}) {
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (composingKey(e)) return
    const key = composerKey(e)
    if (key === '↵' || key === '⌘G') onGo(1)
    else if (key === '⇧↵' || key === '⇧⌘G') onGo(-1)
    else if (key === '⌘F') e.currentTarget.select()
    else if (key === 'Esc') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div className={className ? `find-bar ${className}` : 'find-bar'} role="search" aria-label={label}>
      <TextSearch size={15} />
      <input ref={field} value={query} onChange={(e) => onQuery(e.target.value)} onKeyDown={onKey} placeholder={placeholder} aria-label={t('Find')} spellCheck={false} />
      <span className="muted small nowrap" aria-live="polite">
        {status ?? (query && (count ? t('{n} of {count}', { n: at + 1, count }) : t('Not found')))}
      </span>
      <span className="find-actions">
        <Action className="small" icon={<CaseSensitive size={15} />} label={t('Match case')} aria-pressed={matchCase} onMouseDown={(e) => e.preventDefault()} onClick={() => onMatchCase(!matchCase)} />
        <Action className="small" icon={<ChevronUp size={15} />} label={t('Previous match')} keys="⇧⌘G" disabled={!count} onMouseDown={(e) => e.preventDefault()} onClick={() => onGo(-1)} />
        <Action className="small" icon={<ChevronDown size={15} />} label={t('Next match')} keys="⌘G" disabled={!count} onMouseDown={(e) => e.preventDefault()} onClick={() => onGo(1)} />
        {actions}
        <Action className="small" icon={<X size={14} />} label={t('Close')} keys="Esc" onClick={onClose} />
      </span>
      {children}
    </div>
  )
}
