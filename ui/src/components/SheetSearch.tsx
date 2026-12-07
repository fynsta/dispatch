import { Search, X } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { t } from '../i18n'
import { composingKey } from '../keys'
import { Action } from './Action'

export function SheetSearch({
  query,
  onQuery,
  label,
  autoFocus,
  onKeyDown,
}: {
  query: string
  onQuery: (query: string) => void
  label: string
  autoFocus?: boolean
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
}) {
  return (
    <div className="text-frame sheet-search">
      <Search size={15} />
      <input
        className="text-frame-input"
        type="text"
        role="searchbox"
        value={query}
        placeholder={label}
        aria-label={label}
        autoFocus={autoFocus}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (composingKey(e)) return
          if (e.key === 'Escape' && query) {
            e.nativeEvent.stopPropagation()
            onQuery('')
          } else onKeyDown?.(e)
        }}
      />
      {query && <Action icon={<X size={13} />} label={t('Clear search')} onClick={() => onQuery('')} />}
    </div>
  )
}
