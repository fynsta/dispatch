import { ChevronRight, Keyboard, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { has } from '../../../server/text/fold.ts'
import { t, tx } from '../i18n'
import { clash, clashes, commanded, SHORTCUTS, type Keymap } from '../../../server/keys.ts'
import { DEFAULT_KEYMAP, keymapOf, keyOf, refused, shown as asShown, spokenKey } from '../keys'
import { Hint } from '../components/Controls'
import type { SectionEntry } from './sections'
import { phrase } from '../../../server/text/i18n.ts'

export const shortcutsSection: SectionEntry = {
  id: 'shortcuts',
  label: phrase('Shortcuts'),
  icon: Keyboard,
  find: [{ label: phrase('Shortcuts'), also: 'keys keyboard bindings rebind' }],
}

// How long a key waits for a second key to form a sequence such as G I.
const SEQUENCE_WAIT = 1000

const sameKeys = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i])
/** The shortcuts whose keys differ from their defaults; this is what the settings store. */
const changesOf = (keymap: Keymap): Keymap => Object.fromEntries(Object.entries(keymap).filter(([id, keys]) => !sameKeys(keys, DEFAULT_KEYMAP[id] ?? [])))
/** A shortcut an extension's command adds, under its extension's name. */
type Added = { id: string; label: string; group: string }

/** The key being recorded: the shortcut it is for, the key it replaces (if any), and the first key of a sequence. */
type Recording = { id: string; replacing?: string; first?: string }

/**
 * Settings → Shortcuts: every shortcut and its keys, with rebinding, in groups that open when clicked or when the
 * filter finds something in them. Clicking a key or + records the next keypress; a key already bound elsewhere moves
 * here, with a notice. Saved on each change.
 */
export function ShortcutSettings({ keys, extensions = [], onSave }: { keys?: Keymap; extensions?: Added[]; onSave: (keys: Keymap) => void }) {
  const keymap = useMemo(() => keymapOf(keys), [keys])
  const keysOf = (id: string) => keymap[id] ?? []
  const defaultsOf = (id: string) => DEFAULT_KEYMAP[id] ?? []
  const all = [...SHORTCUTS.map(({ id, label, group }) => ({ id, label: t(label), group: t(group) })), ...extensions]
  const groups = [...new Set(all.map((s) => s.group))]
  const [recording, setRecording] = useState<Recording | null>(null)
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState<string[]>([])
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Keys that shortcuts took from others while Settings is open: the previous owner and the new one, so they can be given back.
  const lent = useRef<{ key: string; from: string; to: string }[]>([])
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => () => clearTimeout(wait.current), [])
  // Focus the button that is recording.
  useEffect(() => {
    if (recording && !recording.first) list.current?.querySelector<HTMLElement>('[data-recording]')?.focus()
  }, [recording])

  // The translated label, which is what the list shows and the filter matches.
  const label = (id: string) => all.find((s) => s.id === id)?.label ?? id
  /** Joins names for the sentences about taking a key: “Star’s or Snooze’s”. */
  const either = (ids: string[]) => ids.map(label).join(t('’s or '))

  /** Removes `key` from the shortcuts in `next` that clash with it when `id` takes it, remembering the previous owners. */
  function take(next: Keymap, id: string, key: string) {
    const others = clashes(next, id, key)
    for (const other of others) {
      const lost = next[other].filter((k) => clash(k, key))
      next[other] = next[other].filter((k) => !lost.includes(k))
      lent.current.push(...lost.map((k) => ({ key: k, from: other, to: id })))
    }
    return others
  }

  /** Returns the keys `id` released (`dropped`) to the shortcuts they were taken from, unless something else uses them now. */
  function giveBack(next: Keymap, id: string, dropped: string[]) {
    const back: string[] = []
    lent.current = lent.current.filter((l) => {
      if (l.to !== id || !dropped.includes(l.key)) return true
      if (clashes(next, l.from, l.key).length || next[l.from].includes(l.key)) return false
      next[l.from] = [...next[l.from], l.key]
      back.push(l.from)
      return false
    })
    return [...new Set(back)]
  }

  /** Notice text for shortcuts that got a key back. */
  const gotBack = (ids: string[]) => (ids.length ? t('{others}’s key is back', { others: either(ids) }) : '')

  /** Binds `key` to the shortcut being recorded, replacing its old key, and takes it from any shortcut it clashes with. */
  function give({ id, replacing }: Recording, key: string) {
    setRecording(null)
    const why = refused(key)
    if (why) return setNotice(why)
    const mine = keysOf(id)
    if (mine.includes(key) && key !== replacing) return setNotice(t('{key} is already {name}’s', { key: spokenKey(key), name: label(id) }))
    // E with E X, or E X with E: the first would run before the second key of the other came.
    const own = mine.find((k) => k !== replacing && clash(k, key))
    if (own) return setNotice(t('{name} can’t have both {own} and {key}', { name: label(id), own: spokenKey(own), key: spokenKey(key) }))
    const next: Keymap = { ...keymap }
    const others = take(next, id, key)
    next[id] = replacing ? mine.map((k) => (k === replacing ? key : k)) : [...mine, key]
    // The replaced key goes back to the shortcut it was originally taken from.
    const back = replacing ? giveBack(next, id, [replacing]) : []
    onSave(changesOf(next))
    setNotice([others.length ? t('{key} is {name}’s now, no longer {others}’s', { key: spokenKey(key), name: label(id), others: either(others) }) : '', gotBack(back)].filter(Boolean).join(' '))
  }

  function onRecordKey(e: KeyboardEvent) {
    if (!recording) return
    // While recording, no other handler gets the key, not even ⌘K or ⌘,.
    e.preventDefault()
    e.stopPropagation()
    clearTimeout(wait.current)
    if (e.key === 'Escape') return setRecording(null)
    const key = keyOf(e.nativeEvent)
    if (!key) return
    if (recording.first) return give(recording, `${recording.first} ${key}`)
    // A key without ⌘, ⌃ or ⌥ may start a sequence; a second key soon after completes it.
    if (commanded(key) || key.includes('⌥') || key.length > 2) return give(recording, key)
    setRecording({ ...recording, first: key })
    // A key that already starts sequences (such as G) always waits for a second key, or it would take over all of them.
    if (!Object.values(keymap).flat().some((k) => k.startsWith(`${key} `))) wait.current = setTimeout(() => give(recording, key), SEQUENCE_WAIT)
  }

  function remove(id: string, key: string) {
    const next: Keymap = { ...keymap, [id]: keysOf(id).filter((k) => k !== key) }
    const back = giveBack(next, id, [key])
    onSave(changesOf(next))
    setNotice([keysOf(id).length > 1 ? t('{name} has one key less', { name: label(id) }) : t('{name} has no key now, only the palette runs it', { name: label(id) }), gotBack(back)].filter(Boolean).join(' '))
  }

  /** Restores a shortcut's default keys, taking them from any other shortcut that has them since. */
  function reset(id: string) {
    const next: Keymap = { ...keymap, [id]: defaultsOf(id) }
    const taken = defaultsOf(id).flatMap((key) => take(next, id, key))
    const back = giveBack(next, id, keysOf(id).filter((k) => !defaultsOf(id).includes(k)))
    onSave(changesOf(next))
    setNotice([taken.length ? t('{name} has its own keys again, no longer {others}’s', { name: label(id), others: either([...new Set(taken)]) }) : '', gotBack(back)].filter(Boolean).join(' '))
  }

  const words = filter.trim().toLowerCase()
  const shown = (id: string) => !words || has(label(id), words) || keysOf(id).some((k) => spokenKey(k).toLowerCase() === words || k.toLowerCase() === words)
  const changed = Object.keys(changesOf(keymap)).length > 0

  return (
    <div className="key-settings">
      <h2>{t('Shortcuts')}</h2>
      <Hint>
        {tx('Click a key to replace it, or + to add one. Two keys in a row, like {first} {second}, make a sequence.', {
          first: <kbd key="first">G</kbd>,
          second: <kbd key="second">I</kbd>,
        })}
      </Hint>
      <div className="key-tools">
        <input type="search" placeholder={t('Find a shortcut or a key')} aria-label={t('Find a shortcut')} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="ghost" disabled={!changed} onClick={() => (onSave({}), setNotice(t('Every shortcut has its own keys again')))}>
          {t('Reset all')}
        </button>
      </div>
      <p className="key-said" role="status">
        {notice}
      </p>
      <div ref={list}>
        {groups.map((group) => {
          const rows = all.filter((s) => s.group === group && shown(s.id))
          if (!rows.length) return null
          const expanded = Boolean(words) || open.includes(group)
          return (
            <section key={group}>
              <h3>
                <button type="button" className="key-group" aria-expanded={expanded} onClick={() => setOpen((all) => (expanded ? all.filter((g) => g !== group) : [...all, group]))}>
                  <ChevronRight size={14} />
                  {group}
                  <span className="muted">{rows.length}</span>
                </button>
              </h3>
              {expanded && rows.map(({ id }) => {
                const name = label(id)
                const here = recording?.id === id ? recording : null
                const waiting = (replacing?: string) => (here && here.replacing === replacing ? { 'data-recording': true, onKeyDown: onRecordKey, onBlur: () => (clearTimeout(wait.current), setRecording(null)) } : {})
                return (
                  <div key={id} className="key-row">
                    <span>{name}</span>
                    <div className="key-chips">
                      {keysOf(id).map((key) => (
                        <span key={key} className="key-chip">
                          <button className="key" aria-label={t('Change {key} for {name}', { key: spokenKey(key), name })} onClick={() => setRecording({ id, replacing: key })} {...waiting(key)}>
                            <kbd>{here?.replacing === key ? (here.first ? `${asShown(here.first)} …` : t('Press keys')) : asShown(key)}</kbd>
                          </button>
                          <button className="icon small" aria-label={t('Remove {key} from {name}', { key: spokenKey(key), name })} onClick={() => remove(id, key)}>
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                      <button className={here && !here.replacing ? 'key adding' : 'icon small'} aria-label={t('Add a key to {name}', { name })} onClick={() => setRecording({ id })} {...waiting(undefined)}>
                        {here && !here.replacing ? <kbd>{here.first ? `${asShown(here.first)} …` : t('Press keys')}</kbd> : <Plus size={13} />}
                      </button>
                      {!sameKeys(keysOf(id), defaultsOf(id)) && (
                        <button
                          className="icon small"
                          aria-label={t('Reset {name}', { name })}
                          title={defaultsOf(id).length ? t('Back to {keys}', { keys: defaultsOf(id).map((k) => asShown(k)).join(', ') }) : t('Back to no key')} onClick={() => reset(id)}>
                          <RotateCcw size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </section>
          )
        })}
      </div>
    </div>
  )
}
