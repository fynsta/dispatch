import { Mails, Search, X } from 'lucide-react'
import type { KeyboardEvent, RefObject } from 'react'
import { t } from '../i18n'
import { composingKey, keyOf, titled } from '../keys'
import { Action } from './Action'
import { Kbd } from './Kbd'
import { HeadSearch } from './SectionHead'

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
            else if (keyOf(e) === '⌘↵' && all) all()
            else if (!onKeyDown?.(e)) return
            e.preventDefault()
            e.stopPropagation()
          }}
        />
        {all && <Action className="small" icon={<Mails size={14} />} label={t('Search all mail and events')} keys="⌘↵" onClick={all} />}
        <Action className="small" icon={<X size={14} />} label={t('Close')} keys="Esc" onClick={onClose} />
      </label>
    </HeadSearch>
  )
}

export function SearchButton({ label, keys, onOpen }: { label: string; keys?: string; onOpen: () => void }) {
  return (
    <button className="window-bar-search" title={titled(label, keys)} onClick={onOpen}>
      <Search size={15} />
      <span className="window-bar-search-label">{label}</span>
      {keys && <Kbd keys={keys} />}
    </button>
  )
}

export function FindButton(props: { label: string; keys?: string; onOpen: () => void }) {
  return (
    <HeadSearch>
      <SearchButton {...props} />
    </HeadSearch>
  )
}
