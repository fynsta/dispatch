import { useRef, type FocusEvent, type KeyboardEvent } from 'react'
import { formatPerson } from '../api'
import { t } from '../i18n'
import { composingKey } from '../keys'

export type Part = 'name' | 'address'

/** A recipient's name and address as written in the field: `Name <address>`, or the address alone. */
export function personOf(entry: string) {
  const named = entry.match(/^\s*"?([^"<]*?)"?\s*<([^>]*)>\s*$/)
  return named ? { name: named[1], address: named[2].trim() } : { name: '', address: entry.trim() }
}

/**
 * A chip opened to change its name and address in place: Tab goes between them, ↵ keeps them, Esc leaves them as they
 * were, and leaving the chip keeps them too. `onDone` gets the new entry (empty when the address was emptied), or
 * undefined when nothing is to change, and whether focus goes back to the chip.
 */
export function RecipientEditor({ entry, part, onDone }: { entry: string; part: Part; onDone: (entry: string | undefined, back: boolean) => void }) {
  const person = personOf(entry)
  const name = useRef<HTMLInputElement>(null)
  const address = useRef<HTMLInputElement>(null)
  const done = useRef(false)

  function finish(keep: boolean, back: boolean) {
    if (done.current) return
    done.current = true
    const written = { name: name.current!.value.trim(), address: address.current!.value.trim() }
    onDone(keep ? (written.address ? formatPerson(written) : '') : undefined, back)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (composingKey(e)) return
    if (e.key === 'Enter') finish(true, true)
    else if (e.key === 'Escape') finish(false, true)
    else if (e.key === 'Tab') (e.currentTarget === name.current ? address : name).current!.focus()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const away = (e: FocusEvent) => !e.currentTarget.contains(e.relatedTarget) && finish(true, false)

  return (
    <span className="recipient recipient-editing" onBlur={away}>
      <input ref={name} className="recipient-edit-name" defaultValue={person.name} aria-label={t('Name')} placeholder={t('Name')} spellCheck={false} autoFocus={part === 'name'} onFocus={(e) => e.target.select()} onKeyDown={onKeyDown} />
      <span className="recipient-edit-address">
        &lt;
        <input ref={address} defaultValue={person.address} aria-label={t('Address')} placeholder={t('Address')} spellCheck={false} autoFocus={part === 'address'} onFocus={(e) => e.target.select()} onKeyDown={onKeyDown} />
        &gt;
      </span>
    </span>
  )
}
