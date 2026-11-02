import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import { fold, variants } from '../../../server/fold.ts'
import { call, formatPerson, type Contact, type ContactGroup, type GroupAddress } from '../api'
import { addressIn } from '../../../server/mail/addresses.ts'
import { isRecipient, recipients } from './drafts'
import { groupKind, loadGroupAddresses } from '../people/groups'
import { t, tn } from '../i18n'
import { composingKey } from '../keys'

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

/** A chip's label (the name, or the address when there is none) and its address, shown on hover. */
function chipOf(entry: string) {
  const named = entry.match(/^\s*"?([^"<]*?)"?\s*<([^>]*)>\s*$/)
  return named?.[1] ? { name: named[1], address: named[2].trim() } : { name: entry, address: named?.[2].trim() ?? entry }
}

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
const keyOf = (s: Suggestion) => (s.kind === 'person' ? s.person.address : `group ${s.group.id}`)

/**
 * A recipients field: comma-separated addresses shown as chips, with suggestions from contacts, contact groups and
 * company directories. Picking a contact group adds each member not yet in; a group address (such as a distribution
 * list) is added as itself. A semicolon or pasted line break separates recipients like a comma.
 */
export function AddressInput({
  value,
  onChange,
  autoFocus,
  label,
  placeholder,
  aside,
}: {
  value: string
  onChange: (value: string) => void
  autoFocus?: boolean
  label?: string
  placeholder?: string
  /** Extra content shown after a chip's name, looked up by address (e.g. a guest's time). */
  aside?: (address: string) => ReactNode
}) {
  const [people, setPeople] = useState<Contact[]>([])
  const [groupList, setGroupList] = useState<ContactGroup[]>([])
  const [groupAddresses, setGroupAddresses] = useState<Map<string, GroupAddress>>(new Map())
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  // Whether the user navigated to a suggestion since the text last changed, rather than it being the default first one.
  const [moved, setMoved] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(Boolean(autoFocus))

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
  useEffect(() => {
    if (!open || term.length < 2 || term.includes('@') || found.term === term) return
    let current = true
    const timer = setTimeout(() => {
      call('GET /api/directory', { q: term })
        .then((list) => current && setFound({ term, people: list.map((p) => ({ name: p.name, address: p.addresses[0], weight: 0 })) }))
        .catch(() => {})
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [open, term])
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

  function pick(s: Suggestion) {
    const added = s.kind === 'person' ? [s.person] : s.group.members.filter((m) => !isTaken(taken, m.address))
    onChange(listed([...chips, ...added.map(formatPerson)]))
    setOpen(false)
  }

  /** Handles a text change: everything followed by a separator becomes chips; the rest stays in the field. */
  function type(text: string) {
    const line = value.slice(0, cut) + text
    const end = chipsEnd(line)
    onChange(end > cut ? listed(recipients(line.slice(0, end).replace(/\n/g, ','))) + line.slice(end).trimStart() : line)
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

  function remove(i: number) {
    onChange(listed(shown.filter((_, n) => n !== i)) + left)
  }

  /** Moves a chip back into the field for editing; any typed text becomes a chip. */
  function edit(i: number) {
    onChange(listed([...shown.filter((_, n) => n !== i), ...(focused && term ? [term] : [])]) + shown[i])
    input.current?.focus()
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (composingKey(e)) return
    const field = e.currentTarget
    if (!matches.length) {
      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && term) settle()
      else if (e.key === 'Backspace' && chips.length && field.selectionStart === 0 && field.selectionEnd === 0) remove(chips.length - 1)
      else return
    } else if (e.key === 'ArrowDown') (setMoved(true), setIndex((i) => (i + 1) % matches.length))
    else if (e.key === 'ArrowUp') (setMoved(true), setIndex((i) => (i - 1 + matches.length) % matches.length))
    else if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') {
      // A fully typed address is taken as is, not completed to a longer one, unless the user navigated to a suggestion.
      const whole = !moved && isRecipient(term) && !matches.some((m) => m.kind === 'person' && m.person.address.toLowerCase() === term.toLowerCase())
      if (!whole) pick(matches[index])
      else if (e.key === 'Enter') settle()
      else return
    }
    else if (e.key === 'Escape') setOpen(false)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <span className="address">
      {shown.map((entry, i) => {
        const chip = chipOf(entry)
        return (
          <span key={`${i} ${entry}`} className="recipient" title={chip.address} aria-invalid={!isRecipient(entry) || undefined} onDoubleClick={() => edit(i)}>
            <span className="recipient-name">{chip.name}</span>
            {aside && isRecipient(entry) && aside(chip.address)}
            {/* Not a <button>: clicking the field's <label> would press the first button inside it. */}
            <span role="button" className="recipient-remove" aria-label={t('Remove {address}', { address: chip.address })} onMouseDown={(e) => e.preventDefault()} onClick={(e) => (e.preventDefault(), remove(i))}>
              ×
            </span>
          </span>
        )
      })}
      <input
        ref={input}
        value={left}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={shown.length ? undefined : placeholder}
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
              key={keyOf(s)}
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
