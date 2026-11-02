import { Mails, Search, X } from 'lucide-react'
import type { KeyboardEvent, RefObject } from 'react'
import { t } from '../i18n'
import { composingKey, shown, titled } from '../keys'
import { Action } from '../mail/Toolbar'
import { HeadSearch } from './SectionHead'

/**
 * A section's search field in the window head. It narrows the section's list as you type; ⌘↵ or the button
 * searches all mail and events instead. Esc closes it.
 */
export function FindField({
  text,
  onText,
  label,
  placeholder,
  field,
  onKeyDown,
  onClose,
  onSearchAll,
}: {
  text: string
  onText: (text: string) => void
  label: string
  placeholder: string
  field?: RefObject<HTMLInputElement | null>
  /** The section's own keys in the field (e.g. ↑ ↓ through its list); returns true when it handled the key. */
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => boolean
  onClose: () => void
  onSearchAll?: (text: string) => void
}) {
  const all = onSearchAll && text.trim() ? () => onSearchAll(text.trim()) : undefined
  return (
    <HeadSearch>
      <label className="search-field">
        <Search size={17} />
        <input
          ref={field}
          autoFocus
          aria-label={label}
          placeholder={placeholder}
          value={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (composingKey(e)) return
            if (e.key === 'Escape') onClose()
            else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && all) all()
            else if (!onKeyDown?.(e)) return
            e.preventDefault()
            e.stopPropagation()
          }}
        />
        {all && (
          <button className="icon small" title={titled(t('Search all mail and events'), shown('⌘↵'))} aria-label={t('Search all mail and events')} onClick={all}>
            <Mails size={14} />
          </button>
        )}
        <button className="icon small" title={titled(t('Close'), 'Esc')} aria-label={t('Close')} onClick={onClose}>
          <X size={14} />
        </button>
      </label>
    </HeadSearch>
  )
}

/** The button that opens the search, in the field's place. */
export function FindButton({ keys, onOpen }: { keys?: string; onOpen: () => void }) {
  return (
    <HeadSearch>
      <Action icon={<Search size={18} />} label={t('Search')} keys={keys} onClick={onOpen} />
    </HeadSearch>
  )
}
