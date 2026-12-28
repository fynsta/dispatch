import { useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { clamp } from '../../../server/numbers.ts'
import { addressIn, domainOf, entriesEnd, formatPerson, isAddress, isRecipient, personIn, typedRecipients } from '../../../server/text/addresses.ts'
import { useRecipientSuggestions, type Suggestion } from '../people/useRecipientSuggestions'
import { t } from '../i18n'
import { keyOf } from '../keys'
import { useListKeys } from '../listKeys'
import { Avatar } from '../components/Avatar'
import { useContextMenu } from '../components/ContextMenu'
import { Suggestions } from '../components/Suggestions'
import { RemoveMark } from '../components/RemoveMark'
import type { Command } from '../components/Palette'
import { RecipientEditor, type Part } from './RecipientEditor'
import { lineOf, partsOf, withRecipients, type Stage } from './recipients'
import { toClipboard } from '../clipboard'

const isFullyTyped = (text: string) => isRecipient(text) && /\.[^.]{2,}$/.test(domainOf(addressIn(text)))

type NearbyField = { label: string; value: string; onChange: (value: string) => void }

let dragged: { entry: string; index: number; field: HTMLElement; leave: () => void } | null = null

export function AddressInput({
  value,
  onChange,
  autoFocus,
  label,
  placeholder,
  aside,
  above = [],
  below = [],
  ref,
}: {
  value: string
  onChange: (value: string) => void
  autoFocus?: boolean
  label?: string
  placeholder?: string
  aside?: (address: string) => ReactNode
  above?: NearbyField[]
  below?: NearbyField[]
  ref?: RefObject<HTMLInputElement | null>
}) {
  const ownRef = useRef<HTMLInputElement>(null)
  const input = ref ?? ownRef
  const box = useRef<HTMLSpanElement>(null)
  const [stage, setStage] = useState<Stage>(autoFocus ? 'entered' : 'away')
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<number | null>(null)
  const [editing, setEditing] = useState<{ index: number; part: Part } | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const menu = useContextMenu({ withKeys: true })

  const { entries, typed } = partsOf(value, stage)
  const term = typed.trim()
  const { suggestions, withKnownName } = useRecipientSuggestions(term, entries, open)
  const fullyTyped = isFullyTyped(term)
  const index = chosen ?? (fullyTyped ? -1 : 0)
  const move = useListKeys({ count: suggestions.length, index, onIndex: setChosen, wrap: true, field: fullyTyped })

  const inInput = entries.length
  const focusAt = (i: number) => (box.current?.querySelector<HTMLElement>(`.recipient[data-index="${i}"]`) ?? input.current)?.focus()
  const focusNext = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (focusNext.current === null) return
    focusAt(focusNext.current)
    focusNext.current = null
  })

  const put = (list: string[], text = typed) => onChange(lineOf(list) + text)
  const add = (added: string[], text = '') => put([...entries, ...added], text)

  function showSuggestions() {
    setOpen(true)
    setChosen(null)
  }

  function pick({ people }: Suggestion) {
    add(people.map(formatPerson))
    setOpen(false)
  }

  function type(text: string) {
    const line = /\s$/.test(text) && isRecipient(text) ? `${text},` : text
    const end = entriesEnd(line)
    setStage('typing')
    add(typedRecipients(line.slice(0, end)).map(withKnownName), line.slice(end).trimStart())
  }

  // A one-line input would otherwise join pasted lines.
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text/plain').trim()
    const words = text.split(/\s+/).map((word) => word.replace(/^mailto:/i, ''))
    const pasted = words.every(isAddress) ? words.join(', ') : text
    const field = e.currentTarget
    const line = `${typed.slice(0, field.selectionStart ?? typed.length)}${pasted}${typed.slice(field.selectionEnd ?? typed.length)}`
    if (!/[,;\n]/.test(pasted) && !isRecipient(line)) return
    e.preventDefault()
    type(`${line}\n`)
  }

  function remove(i: number) {
    if (box.current!.contains(document.activeElement)) focusNext.current = inInput
    put(entries.toSpliced(i, 1))
  }

  function removeSelecting(i: number, next: number) {
    remove(i)
    focusNext.current = clamp(next, 0, entries.length - 2)
  }

  function reorder(from: number, to: number) {
    focusNext.current = to
    put(entries.toSpliced(from, 1).toSpliced(to, 0, entries[from]))
  }

  function moveTo(field: NearbyField, i: number) {
    field.onChange(withRecipients(field.value, [entries[i]]))
    removeSelecting(i, i)
  }

  function edited(i: number, entry: string | undefined, back: boolean) {
    setEditing(null)
    if (back) focusNext.current = i
    if (entry === '' && back) removeSelecting(i, i)
    else if (entry === '') remove(i)
    else if (entry !== undefined && entry !== entries[i]) put(entries.with(i, entry))
  }

  function commandsFor(i: number): Command[] {
    const edit = (part: Part) => () => setEditing({ index: i, part })
    return [
      { id: 'recipient-edit-name', label: t('Edit name'), keys: '↵', group: 'edit', run: edit('name') },
      { id: 'recipient-edit-address', label: t('Edit address'), keys: '⇧↵', group: 'edit', run: edit('address') },
      { id: 'recipient-copy', label: t('Copy'), keys: '⌘C', group: 'edit', run: () => void toClipboard(entries[i]) },
      ...[...above, ...below].map((field) => ({
        id: `recipient-move-${field.label}`,
        label: t('Move to {field}', { field: field.label }),
        keys: field === above.at(-1) ? '⌥↑' : field === below[0] ? '⌥↓' : undefined,
        group: 'move',
        run: () => moveTo(field, i),
      })),
      { id: 'recipient-remove', label: t('Remove'), keys: '⌫', group: 'remove', danger: true, run: () => removeSelecting(i, i - 1) },
    ]
  }

  function onChipKeyDown(e: KeyboardEvent<HTMLElement>, i: number) {
    const key = keyOf(e)
    const command = key && commandsFor(i).find(({ keys }) => keys === key)
    if (command) command.run()
    else if (key === '←') focusAt(Math.max(0, i - 1))
    else if (key === '→') focusAt(i + 1)
    else if (key === '⌥←' && i > 0) reorder(i, i - 1)
    else if (key === '⌥→' && i < entries.length - 1) reorder(i, i + 1)
    else if (key === '⌦') removeSelecting(i, i)
    else if (key === 'F2') setEditing({ index: i, part: 'name' })
    else if (key === 'Esc') focusAt(inInput)
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) return (focusAt(inInput), e.stopPropagation())
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  function leave(e: FocusEvent) {
    const windowOnly = document.activeElement === e.currentTarget
    setOpen(false)
    if (!windowOnly) setStage('away')
  }

  function startDrag(e: DragEvent, i: number) {
    dragged = { entry: entries[i], index: i, field: box.current!, leave: () => remove(i) }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', entries[i])
  }

  function endDrag() {
    dragged = null
    setDropAt(null)
  }

  function dragOver(e: DragEvent, at: number) {
    if (!dragged) return
    e.preventDefault()
    e.stopPropagation()
    setDropAt(at)
  }

  function drop(e: DragEvent) {
    if (!dragged || dropAt === null) return
    e.preventDefault()
    if (dragged.field === box.current) reorder(dragged.index, dropAt > dragged.index ? dropAt - 1 : dropAt)
    else {
      put(entries.toSpliced(dropAt, 0, dragged.entry))
      dragged.leave()
    }
    endDrag()
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const { selectionStart, selectionEnd } = e.currentTarget
    const atStart = selectionStart === 0 && selectionEnd === 0
    const taking = (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || (e.key === 'Tab' && !e.shiftKey)
    if (taking && term) suggestions[index] ? pick(suggestions[index]) : add([withKnownName(term)])
    else if (e.key === 'Escape' && suggestions.length) setOpen(false)
    else if (e.key === 'ArrowDown' && term && !open) showSuggestions()
    else if ((e.key === 'Backspace' || e.key === 'ArrowLeft') && entries.length && atStart) focusAt(entries.length - 1)
    else if (!move(e)) return
    if (e.key === 'Tab') return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <span
      ref={box}
      className="address"
      onDragOver={(e) => dragOver(e, entries.length)}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropAt(null)}
      onDrop={drop}
    >
      {entries.map((entry, i) => {
        const person = personIn(entry)
        const valid = isRecipient(entry)
        if (editing?.index === i) return <RecipientEditor key={`${i} ${entry}`} entry={entry} part={editing.part} onDone={(changed, back) => edited(i, changed, back)} />
        return (
          <span
            key={`${i} ${entry}`}
            className="recipient"
            data-index={i}
            data-drop={dropAt === i || undefined}
            tabIndex={-1}
            draggable
            title={person.address}
            aria-invalid={!valid || undefined}
            onClick={(e) => e.preventDefault()}
            onDoubleClick={() => setEditing({ index: i, part: person.name ? 'name' : 'address' })}
            onKeyDown={(e) => onChipKeyDown(e, i)}
            onContextMenu={(e) => (e.currentTarget.focus(), menu.open(e, commandsFor(i)))}
            onDragStart={(e) => startDrag(e, i)}
            onDragOver={(e) => dragOver(e, i)}
            onDragEnd={endDrag}
          >
            {valid && <Avatar person={person} small />}
            <span className="recipient-name">{person.name || person.address}</span>
            {aside && valid && aside(person.address)}
            <RemoveMark label={t('Remove {address}', { address: person.address })} onRemove={() => remove(i)} />
          </span>
        )
      })}
      {menu.menu}
      <input
        ref={input}
        value={typed}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={entries.length ? undefined : placeholder}
        data-drop={dropAt === entries.length || undefined}
        spellCheck={false}
        onChange={(e) => (type(e.target.value), showSuggestions())}
        onPaste={paste}
        onKeyDown={onKeyDown}
        onClick={showSuggestions}
        onFocus={() => setStage((s) => (s === 'typing' ? s : 'entered'))}
        onBlur={leave}
      />
      <Suggestions items={suggestions} index={index} keyOf={({ key }) => key} onIndex={setChosen} onPick={pick}>
        {({ name, note }) => (
          <>
            <span>{name}</span>
            {note && <span className="muted">{note}</span>}
          </>
        )}
      </Suggestions>
    </span>
  )
}
