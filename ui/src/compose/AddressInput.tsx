import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { fold, variants } from '../../../server/text/fold.ts'
import { call, formatPerson } from '../api'
import { addressIn } from '../../../server/text/addresses.ts'
import { isRecipient, personOf, recipients, typedRecipients } from './drafts'
import { groupKind, loadGroupAddresses } from '../people/groups'
import { t, tn } from '../i18n'
import { composingKey, keyOf } from '../keys'
import { useListKeys } from '../listKeys'
import { useDirectory } from '../useCalled'
import { Avatar } from '../components/Avatar'
import { ContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { RecipientEditor, type Part } from './RecipientEditor'
import type { Contact, ContactGroup, GroupAddress } from '../../../server/api/people.js'

/** Offset where the chip part of the field ends: just after the last comma, semicolon or line break outside quotes and <…>. */
function chipsEnd(line: string) {
  let end = 0
  let quoted = false
  let angled = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '\\' && quoted) i++
    else if (char === '"' && !angled) quoted = !quoted
    else if (char === '<' && !quoted) angled = true
    else if (char === '>' && !quoted) angled = false
    else if (!quoted && !angled && /[,;\n]/.test(char)) end = i + 1
  }
  return end
}

/** Joins recipients into the field's value, each followed by a comma. */
const listed = (entries: string[]) => entries.map((e) => `${e}, `).join('')

/** A field's value with `entries` added after its chips, before what is being typed. */
function withRecipients(value: string, entries: string[]) {
  const cut = chipsEnd(value)
  return listed([...recipients(value.slice(0, cut)), ...entries]) + value.slice(cut)
}

/** Another recipients field a chip can be moved to. */
export type OtherField = { label: string; place: 'above' | 'below'; value: string; onChange: (value: string) => void }

// The chip being dragged, from whichever field: dropped in another, it leaves its own.
let dragged: { entry: string; index: number; field: HTMLElement; leave: () => void } | null = null

// Contacts and contact groups are cached and refetched after ten minutes.
let contacts: { at: number; list: Promise<Contact[]> } | null = null
export function loadContacts() {
  if (!contacts || contacts.at < Date.now() - 10 * 60_000) {
    contacts = { at: Date.now(), list: call('GET /api/contacts').catch(() => ((contacts = null), [])) }
  }
  return contacts.list
}
let groups: { at: number; list: Promise<ContactGroup[]> } | null = null
/** Clears the cached contact groups (after a change) so the next suggestions refetch. */
export const forgetGroups = () => void (groups = null)

export function loadGroups() {
  if (!groups || groups.at < Date.now() - 10 * 60_000) {
    groups = { at: Date.now(), list: call('GET /api/groups').catch(() => ((groups = null), [])) }
  }
  return groups.list
}

/** Whether the whole address is already a recipient. */
const isTaken = (taken: Set<string>, address: string) => taken.has(address.toLowerCase())

/** Up to 6 contacts with a name word or address starting with `text`; names and addresses that start with it rank first. */
export function suggest(list: Contact[], text: string, taken: Set<string>) {
  const terms = variants(text.trim())
  if (!terms[0]) return []
  // Ranks by the better of the typed text and its ae/oe/ue variant for ä/ö/ü.
  const rank = (c: Contact) => {
    const name = fold(c.name)
    const address = fold(c.address)
    const by = (term: string) => {
      if (name.startsWith(term) || address.startsWith(term)) return 0
      if (name.split(/[\s.,'-]+/).some((word) => word.startsWith(term))) return 1
      return term.length > 2 && address.includes(term) ? 2 : -1
    }
    const found = terms.map(by).filter((r) => r >= 0)
    return found.length ? Math.min(...found) : -1
  }
  return list
    .map((c) => ({ c, rank: rank(c) }))
    .filter(({ c, rank }) => rank >= 0 && !isTaken(taken, c.address))
    .sort((a, b) => a.rank - b.rank || b.c.weight - a.c.weight)
    .slice(0, 6)
    .map(({ c }) => c)
}

/** Up to 3 contact groups with a name word starting with `text` (whole-name matches first), skipping groups whose members are all taken. */
export function suggestGroups(list: ContactGroup[], text: string, taken: Set<string>) {
  const terms = variants(text.trim())
  if (!terms[0]) return []
  const rank = (g: ContactGroup) => {
    const name = fold(g.name)
    const by = (term: string) => (name.startsWith(term) ? 0 : name.split(/[\s.,'-]+/).some((word) => word.startsWith(term)) ? 1 : -1)
    const found = terms.map(by).filter((r) => r >= 0)
    return found.length ? Math.min(...found) : -1
  }
  return list
    .map((g) => ({ g, rank: rank(g) }))
    .filter(({ g, rank }) => rank >= 0 && g.members.some((m) => !isTaken(taken, m.address)))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 3)
    .map(({ g }) => g)
}

type Suggestion = { kind: 'person'; person: Contact } | { kind: 'group'; group: ContactGroup }
const suggestionKey = (s: Suggestion) => (s.kind === 'person' ? s.person.address : `group ${s.group.id}`)

/**
 * A recipients field: comma-separated addresses shown as chips, with suggestions from contacts, contact groups and
 * company directories. Picking a contact group adds each member not yet in; a group address (such as a distribution
 * list) is added as itself. A semicolon or pasted line break separates recipients like a comma. Chips are selected
 * with ← and → from the start of the field, edited in place, reordered, and moved to the `others` fields.
 */
export function AddressInput({
  value,
  onChange,
  autoFocus,
  label,
  placeholder,
  aside,
  others = [],
}: {
  value: string
  onChange: (value: string) => void
  autoFocus?: boolean
  label?: string
  placeholder?: string
  /** Extra content shown after a chip's name, looked up by address (e.g. a guest's time). */
  aside?: (address: string) => ReactNode
  /** The fields a chip can move to: ⌥↑ to the nearest above, ⌥↓ to the nearest below, any from its menu. */
  others?: OtherField[]
}) {
  const [people, setPeople] = useState<Contact[]>([])
  const [groupList, setGroupList] = useState<ContactGroup[]>([])
  const [groupAddresses, setGroupAddresses] = useState<Map<string, GroupAddress>>(new Map())
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  // Whether the user navigated to a suggestion since the text last changed, rather than it being the default first one.
  const [moved, setMoved] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLSpanElement>(null)
  const [focused, setFocused] = useState(Boolean(autoFocus))
  const [editing, setEditing] = useState<{ index: number; part: Part } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; index: number } | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  // Where focus goes once a change to the chips has rendered.
  const focusNext = useRef<number | 'input' | null>(null)
  const chipAt = (i: number) => box.current?.querySelector<HTMLElement>(`.recipient[data-index="${i}"]`)
  useLayoutEffect(() => {
    const next = focusNext.current
    if (next === null) return
    focusNext.current = null
    ;(next === 'input' ? input.current : chipAt(next))?.focus()
  })

  useEffect(() => {
    // Group addresses not yet among the contacts are suggested too, after the people.
    Promise.all([loadContacts(), loadGroupAddresses()]).then(([found, groups]) => {
      const known = new Set(found.map((c) => c.address))
      setPeople([...found, ...[...groups.values()].filter((g) => !known.has(g.address)).map((g) => ({ name: g.name, address: g.address, weight: 0 }))])
      setGroupAddresses(groups)
    })
    loadGroups().then(setGroupList)
  }, [])

  const cut = chipsEnd(value)
  const chips = recipients(value.slice(0, cut))
  const typed = value.slice(cut)
  const term = typed.trim()
  // When unfocused, the typed text shows as a chip too, without changing the draft.
  const shown = focused || !term ? chips : [...chips, term]
  const left = focused ? typed.trimStart() : ''
  // Directories are queried once typing pauses (the server returns none if there are no directories).
  const [found, setFound] = useState<{ term: string; people: Contact[] }>({ term: '', people: [] })
  const asking = open && term.length >= 2 && !term.includes('@') && found.term !== term ? term : null
  useDirectory(asking, (list) => setFound({ term: asking!, people: list.map((p) => ({ name: p.name, address: p.addresses[0], weight: 0 })) }))
  const taken = new Set(chips.map(addressIn))
  const knownPeople = open ? suggest(people, typed, taken) : []
  const directoryPeople = open && found.term === term ? found.people.filter((p) => !isTaken(taken, p.address) && !knownPeople.some((k) => k.address === p.address)) : []
  // Groups whose name starts with the typed text come before the people; groups matching a later word come after.
  const matchingGroups = open ? suggestGroups(groupList, typed, taken) : []
  const leadingGroups = matchingGroups.filter((g) => variants(term).some((v) => fold(g.name).startsWith(v)))
  const matches: Suggestion[] = [
    ...leadingGroups.map((group) => ({ kind: 'group' as const, group })),
    ...[...knownPeople, ...directoryPeople].map((person) => ({ kind: 'person' as const, person })),
    ...matchingGroups.filter((g) => !leadingGroups.includes(g)).map((group) => ({ kind: 'group' as const, group })),
  ].slice(0, 8)
  const move = useListKeys({ count: matches.length, index, onIndex: setIndex, wrap: true })

  function pick(s: Suggestion) {
    const added = s.kind === 'person' ? [s.person] : s.group.members.filter((m) => !isTaken(taken, m.address))
    onChange(listed([...chips, ...added.map(formatPerson)]))
    setOpen(false)
  }

  /** Handles a text change: what is typed up to a separator becomes chips after those there are; the rest stays in the field. */
  function type(text: string) {
    const end = chipsEnd(text)
    onChange(end ? listed([...chips, ...typedRecipients(text.slice(0, end).replace(/\n/g, ','))]) + text.slice(end).trimStart() : value.slice(0, cut) + text)
  }

  /** Turns the typed text into a chip, if any. */
  function settle() {
    if (term) onChange(listed([...chips, term]))
  }

  /** Pasted line breaks separate addresses; a one-line input would otherwise join them. */
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text/plain')
    if (!/[,;\n]/.test(text.trim())) return
    e.preventDefault()
    const field = e.currentTarget
    type(`${typed.slice(0, field.selectionStart ?? typed.length)}${text.trim()}${typed.slice(field.selectionEnd ?? typed.length)}\n`)
  }

  const setList = (list: string[]) => onChange(listed(list) + left)

  const remove = (i: number) => setList(shown.filter((_, n) => n !== i))

  /** Takes chip `i` away, then selects the chip at `next` among those left, or the field when none are. */
  function removeSelecting(i: number, next: number) {
    remove(i)
    focusNext.current = shown.length > 1 ? Math.max(0, Math.min(next, shown.length - 2)) : 'input'
  }

  /** Moves chip `from` to stand at `to` among the others. */
  function reorder(from: number, to: number) {
    const list = shown.filter((_, n) => n !== from)
    list.splice(to, 0, shown[from])
    setList(list)
  }

  function sendTo(other: OtherField, i: number) {
    other.onChange(withRecipients(other.value, [shown[i]]))
    removeSelecting(i, i)
  }

  const nearest = (place: OtherField['place']) => (place === 'above' ? others.filter((o) => o.place === 'above').at(-1) : others.find((o) => o.place === 'below'))

  const copy = (i: number) => void navigator.clipboard?.writeText(shown[i])

  function edited(i: number, entry: string | undefined, back: boolean) {
    setEditing(null)
    if (back) focusNext.current = i
    if (entry === '') removeSelecting(i, i)
    else if (entry !== undefined && entry !== shown[i]) setList(shown.map((e, n) => (n === i ? entry : e)))
  }

  function onChipKeyDown(e: KeyboardEvent<HTMLElement>, i: number) {
    const last = shown.length - 1
    const key = keyOf(e)
    const other = key === '⌥↑' ? nearest('above') : key === '⌥↓' ? nearest('below') : undefined
    if (key === '←') chipAt(i - 1)?.focus()
    else if (key === '→') (i < last ? chipAt(i + 1) : input.current)?.focus()
    else if ((key === '⌥←' && i > 0) || (key === '⌥→' && i < last)) {
      focusNext.current = key === '⌥←' ? i - 1 : i + 1
      reorder(i, focusNext.current)
    } else if (other) sendTo(other, i)
    else if (key === '⌫' || key === '⌦') removeSelecting(i, key === '⌫' ? i - 1 : i)
    else if (key === '↵' || key === '⇧↵' || key === 'F2') setEditing({ index: i, part: key === '⇧↵' ? 'address' : 'name' })
    else if (key === '⌘C') copy(i)
    else if (key === 'Esc') input.current?.focus()
    // A character typed on a chip goes on into the field.
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) return (input.current?.focus(), e.stopPropagation())
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  function menuFor(i: number): Command[] {
    const edit = (part: Part) => () => setEditing({ index: i, part })
    return [
      { id: 'recipient-edit-name', label: t('Edit name'), keys: '↵', group: 'edit', run: edit('name') },
      { id: 'recipient-edit-address', label: t('Edit address'), keys: '⇧↵', group: 'edit', run: edit('address') },
      { id: 'recipient-copy', label: t('Copy'), keys: '⌘C', group: 'edit', run: () => copy(i) },
      ...others.map((o) => ({
        id: `recipient-move-${o.label}`,
        label: t('Move to {field}', { field: o.label }),
        keys: o === nearest('above') ? '⌥↑' : o === nearest('below') ? '⌥↓' : undefined,
        group: 'move',
        run: () => sendTo(o, i),
      })),
      { id: 'recipient-remove', label: t('Remove'), keys: '⌫', group: 'remove', danger: true, run: () => removeSelecting(i, i - 1) },
    ]
  }

  function startDrag(e: DragEvent, i: number) {
    dragged = { entry: shown[i], index: i, field: box.current!, leave: () => remove(i) }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', shown[i])
  }

  /** Shows where a dragged chip would land: before chip `at`, or after the last. */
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
      setList(shown.toSpliced(dropAt, 0, dragged.entry))
      dragged.leave()
    }
    dragged = null
    setDropAt(null)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (composingKey(e)) return
    const field = e.currentTarget
    const atStart = field.selectionStart === 0 && field.selectionEnd === 0
    const taking = (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || (e.key === 'Tab' && !e.shiftKey)
    if (!matches.length) {
      if (taking && term) settle()
      else if ((e.key === 'Backspace' || e.key === 'ArrowLeft') && chips.length && atStart) chipAt(chips.length - 1)?.focus()
      else return
    } else if (move(e)) setMoved(true)
    else if (taking) {
      // A fully typed address is taken as is, not completed to a longer one, unless the user navigated to a suggestion.
      const whole = !moved && isRecipient(term) && !matches.some((m) => m.kind === 'person' && m.person.address.toLowerCase() === term.toLowerCase())
      if (whole) settle()
      else pick(matches[index])
    }
    else if (e.key === 'Escape') setOpen(false)
    else return
    // Tab takes the address and still goes on to the next field.
    if (e.key === 'Tab') return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <span
      ref={box}
      className="address"
      onDragOver={(e) => dragOver(e, shown.length)}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropAt(null)}
      onDrop={drop}
    >
      {shown.map((entry, i) => {
        const person = personOf(entry)
        const valid = isRecipient(entry)
        if (editing?.index === i) return <RecipientEditor key={`${i} ${entry}`} entry={entry} part={editing.part} onDone={(changed, back) => edited(i, changed, back)} />
        return (
          // A click is kept from the field's <label>, which would move focus on into the field.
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
            onContextMenu={(e) => (e.preventDefault(), e.currentTarget.focus(), setMenu({ x: e.clientX, y: e.clientY, index: i }))}
            onDragStart={(e) => startDrag(e, i)}
            onDragOver={(e) => dragOver(e, i)}
            onDragEnd={() => ((dragged = null), setDropAt(null))}
          >
            {valid && <Avatar person={person} small />}
            <span className="recipient-name">{person.name || person.address}</span>
            {aside && valid && aside(person.address)}
            {/* Not a <button>: clicking the field's <label> would press the first button inside it. */}
            <span role="button" className="recipient-remove" aria-label={t('Remove {address}', { address: person.address })} onMouseDown={(e) => e.preventDefault()} onClick={(e) => (e.preventDefault(), remove(i))}>
              ×
            </span>
          </span>
        )
      })}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuFor(menu.index)} withKeys onClose={() => setMenu(null)} />}
      <input
        ref={input}
        value={left}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={shown.length ? undefined : placeholder}
        data-drop={dropAt === shown.length || undefined}
        spellCheck={false}
        onChange={(e) => (type(e.target.value), setOpen(true), setIndex(0), setMoved(false))}
        onPaste={paste}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => (setOpen(false), setFocused(false))}
      />
      {matches.length > 0 && (
        <span className="suggestions" role="listbox">
          {matches.map((s, i) => (
            <span
              key={suggestionKey(s)}
              role="option"
              aria-selected={i === index}
              className="suggestion"
              data-selected={i === index || undefined}
              onMouseDown={(e) => (e.preventDefault(), pick(s))}
              onMouseEnter={() => (setIndex(i), setMoved(true))}
            >
              {s.kind === 'person' && groupAddresses.has(s.person.address) ? (
                <>
                  <span>{s.person.name || s.person.address}</span>
                  <span className="muted">
                    {[groupKind(groupAddresses.get(s.person.address)!.kind), groupAddresses.get(s.person.address)!.size != null && tn(groupAddresses.get(s.person.address)!.size!, '{n} person', '{n} people'), s.person.name && s.person.address]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </>
              ) : s.kind === 'person' ? (
                <>
                  <span>{s.person.name || s.person.address}</span>
                  {s.person.name && <span className="muted">{s.person.address}</span>}
                </>
              ) : (
                <>
                  <span>{s.group.name}</span>
                  <span className="muted">
                    {tn(s.group.members.length, '{n} person', '{n} people')} · {s.group.where}
                  </span>
                </>
              )}
            </span>
          ))}
        </span>
      )}
    </span>
  )
}
