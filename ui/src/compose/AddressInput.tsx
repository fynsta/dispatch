import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import { fold, variants } from '../../../server/fold.ts'
import { call, formatPerson, type Contact, type ContactGroup, type GroupAddress } from '../api'
import { addressIn } from '../../../server/mail/addresses.ts'
import { isRecipient, recipients } from './drafts'
import { groupKind, loadGroupAddresses } from '../people/groups'
import { t, tn } from '../i18n'
import { composingKey } from '../keys'

/** Where the recipients that show as chips end: just after the last comma, semicolon or line break outside quotes and <…>. */
function chipsEnd(line: string) {
  let end = 0
  let quoted = false
  let angled = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '\\' && quoted) i++
    else if (c === '"' && !angled) quoted = !quoted
    else if (c === '<' && !quoted) angled = true
    else if (c === '>' && !quoted) angled = false
    else if (!quoted && !angled && /[,;\n]/.test(c)) end = i + 1
  }
  return end
}

/** Recipients written back as the field keeps them, each followed by a comma. */
const listed = (entries: string[]) => entries.map((e) => `${e}, `).join('')

/** What a chip shows: the name, or the address when there is none; and the address, shown on hover. */
function chipOf(entry: string) {
  const named = entry.match(/^\s*"?([^"<]*?)"?\s*<([^>]*)>\s*$/)
  return named?.[1] ? { name: named[1], address: named[2].trim() } : { name: entry, address: named?.[2].trim() ?? entry }
}

// The people and the contact groups to suggest, each fetched once and again after ten minutes.
let contacts: { at: number; list: Promise<Contact[]> } | null = null
export function loadContacts() {
  if (!contacts || contacts.at < Date.now() - 10 * 60_000) {
    contacts = { at: Date.now(), list: call('GET /api/contacts').catch(() => ((contacts = null), [])) }
  }
  return contacts.list
}
let groups: { at: number; list: Promise<ContactGroup[]> } | null = null
/** Forgets the contact groups, as after one changed: the next suggestions ask again. */
export const forgetGroups = () => void (groups = null)

/** The contact groups, fetched once and again after ten minutes. */
export function loadGroups() {
  if (!groups || groups.at < Date.now() - 10 * 60_000) {
    groups = { at: Date.now(), list: call('GET /api/groups').catch(() => ((groups = null), [])) }
  }
  return groups.list
}

/** Whether an address is among those already in: a whole address of them, not the end or the start of another's. */
const isTaken = (taken: Set<string>, address: string) => taken.has(address.toLowerCase())

/** People whose name has a word starting with `text`, or whose address does; names and addresses that start with it come first. */
export function suggest(list: Contact[], text: string, taken: Set<string>) {
  const terms = variants(text.trim())
  if (!terms[0]) return []
  // As typed, and as typed with ae, oe and ue for ä, ö and ü; the better of the two.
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

/** Contact groups with a word of their name starting with `text`, those starting with it first, leaving out those whose members are all in already. */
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
 * A recipients field: comma-separated addresses, each before the last comma shown as a chip, with people and contact
 * groups suggested as you type, and then whom the company directories have. Picking a contact group puts in each of its
 * members not in already; a group address, such as a distribution list, goes in as itself, marked as what it is. A
 * semicolon or a line pasted separates them as a comma does.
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
  /** What a chip shows after the name, by its address, such as a guest's time. */
  aside?: (address: string) => ReactNode
}) {
  const [people, setPeople] = useState<Contact[]>([])
  const [groupList, setGroupList] = useState<ContactGroup[]>([])
  const [groupAddresses, setGroupAddresses] = useState<Map<string, GroupAddress>>(new Map())
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  // Whether a suggestion was moved to since the typing last changed, rather than the first one being there by default.
  const [moved, setMoved] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(Boolean(autoFocus))

  useEffect(() => {
    // Group addresses nobody has written to yet are suggested too, after the people.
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
  // Away from the field, what was typed shows as a chip too, without the draft changing for it.
  const shown = focused || !term ? chips : [...chips, term]
  const left = focused ? typed.trimStart() : ''
  // The directories are asked once typing pauses; the server answers none where there are no directories.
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
  const known = open ? suggest(people, typed, taken) : []
  const others = open && found.term === term ? found.people.filter((p) => !isTaken(taken, p.address) && !known.some((k) => k.address === p.address)) : []
  // A group whose name starts with what was typed comes before the people; one with a later word of it, after them.
  const named = open ? suggestGroups(groupList, typed, taken) : []
  const first = named.filter((g) => variants(term).some((v) => fold(g.name).startsWith(v)))
  const matches: Suggestion[] = [
    ...first.map((group) => ({ kind: 'group' as const, group })),
    ...[...known, ...others].map((person) => ({ kind: 'person' as const, person })),
    ...named.filter((g) => !first.includes(g)).map((group) => ({ kind: 'group' as const, group })),
  ].slice(0, 8)

  function pick(s: Suggestion) {
    const added = s.kind === 'person' ? [s.person] : s.group.members.filter((m) => !isTaken(taken, m.address))
    onChange(listed([...chips, ...added.map(formatPerson)]))
    setOpen(false)
  }

  /** The text in the field changed: what has a separator after it becomes chips, and the rest stays to be typed on. */
  function type(text: string) {
    const line = value.slice(0, cut) + text
    const end = chipsEnd(line)
    onChange(end > cut ? listed(recipients(line.slice(0, end).replace(/\n/g, ','))) + line.slice(end).trimStart() : line)
  }

  /** What is typed becomes a chip, if there is anything. */
  function settle() {
    if (term) onChange(listed([...chips, term]))
  }

  /** Lines pasted separate addresses, which a one-line field would run together. */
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

  /** A chip goes back into the field, to be changed there; what was typed becomes a chip in its place. */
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
      // A whole address typed is the one meant, not another that starts with it, unless one of those was moved to.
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
            {/* Not a <button>: the first one in the field's <label> would be what clicking the label presses. */}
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
