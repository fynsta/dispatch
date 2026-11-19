import { CaseSensitive, ChevronDown, ChevronUp, TextSearch, X } from 'lucide-react'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { t } from '../i18n'
import { composingKey, shown, titled } from '../keys'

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
    const command = e.metaKey || e.ctrlKey
    const letter = e.code?.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase()
    if ((e.key === 'Enter' && !command) || (command && letter === 'g')) onGo(e.shiftKey ? -1 : 1)
    else if (command && letter === 'f' && !e.altKey) e.currentTarget.select()
    else if (e.key === 'Escape') onClose()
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
        <button className="icon small" aria-pressed={matchCase} aria-label={t('Match case')} title={t('Match case')} onMouseDown={(e) => e.preventDefault()} onClick={() => onMatchCase(!matchCase)}>
          <CaseSensitive size={15} />
        </button>
        <button className="icon small" aria-label={t('Previous match')} title={titled(t('Previous match'), shown('⇧⌘G'))} disabled={!count} onMouseDown={(e) => e.preventDefault()} onClick={() => onGo(-1)}>
          <ChevronUp size={15} />
        </button>
        <button className="icon small" aria-label={t('Next match')} title={titled(t('Next match'), shown('⌘G'))} disabled={!count} onMouseDown={(e) => e.preventDefault()} onClick={() => onGo(1)}>
          <ChevronDown size={15} />
        </button>
        {actions}
        <button className="icon small" aria-label={t('Close')} title={titled(t('Close'), 'Esc')} onClick={onClose}>
          <X size={14} />
        </button>
      </span>
      {children}
    </div>
  )
}
