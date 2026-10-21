import { Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { byId, clashes, commanded, DEFAULT_KEYMAP, keymapOf, keyOf, refused, SHORTCUTS, type Keymap } from './keys'
import { Hint } from './Settings'
import { spoken } from './Shortcuts'

// How long a key waits for a second one after it, to make a sequence such as G I.
const SEQUENCE_WAIT = 1000

const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i])
/** Only the shortcuts whose keys differ from their defaults, as the settings keep them. */
const changesOf = (keymap: Keymap): Keymap => Object.fromEntries(Object.entries(keymap).filter(([id, keys]) => !same(keys, DEFAULT_KEYMAP[id] ?? [])))
const groups = [...new Set(SHORTCUTS.map((s) => s.group))]

/** Where a key is being pressed: for which shortcut, which of its keys it replaces if any, and the first key of a sequence. */
type Recording = { id: string; replacing?: string; first?: string }

/**
 * Settings → Shortcuts: every shortcut and its keys, to give it others. A click on a key, or on +, waits for the keys
 * to press; one already another's moves here, and says so. Saved as each changes.
 */
export function ShortcutSettings({ keys, onSave }: { keys?: Keymap; onSave: (keys: Keymap) => void }) {
  const keymap = useMemo(() => keymapOf(keys), [keys])
  const [recording, setRecording] = useState<Recording | null>(null)
  const [said, setSaid] = useState('')
  const [filter, setFilter] = useState('')
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => () => clearTimeout(wait.current), [])
  // The button now waiting for keys takes them.
  useEffect(() => {
    if (recording && !recording.first) list.current?.querySelector<HTMLElement>('[data-recording]')?.focus()
  }, [recording])

  const label = (id: string) => byId.get(id)?.label ?? id

  /** Gives `key` to the shortcut being recorded, in place of the key it replaces, and takes it from any it clashes with. */
  function give({ id, replacing }: Recording, key: string) {
    setRecording(null)
    const why = refused(key)
    if (why) return setSaid(why)
    const mine = keymap[id] ?? []
    if (mine.includes(key) && key !== replacing) return setSaid(`${spoken(key)} is already ${label(id)}’s`)
    const others = clashes(keymap, id, key)
    const next: Keymap = { ...keymap }
    for (const other of others) next[other] = next[other].filter((k) => k !== key && !k.startsWith(`${key} `) && !key.startsWith(`${k} `))
    next[id] = replacing ? mine.map((k) => (k === replacing ? key : k)) : [...mine, key]
    onSave(changesOf(next))
    setSaid(others.length ? `${spoken(key)} is ${label(id)}’s now, no longer ${others.map(label).join('’s or ')}’s` : '')
  }

  function onRecordKey(e: KeyboardEvent) {
    if (!recording) return
    // Nothing else hears a key meant for a shortcut, not even ⌘K or ⌘,.
    e.preventDefault()
    e.stopPropagation()
    clearTimeout(wait.current)
    if (e.key === 'Escape' && !recording.first) return setRecording(null)
    const key = keyOf(e.nativeEvent)
    if (!key) return
    if (recording.first) return give(recording, `${recording.first} ${key}`)
    // A key without ⌘, ⌃ or ⌥ may start a sequence: a second one soon after makes it one.
    if (commanded(key) || key.includes('⌥') || key.length > 2) return give(recording, key)
    setRecording({ ...recording, first: key })
    // One that already starts sequences, such as G, waits for the second key: alone it would take all of them.
    if (!Object.values(keymap).flat().some((k) => k.startsWith(`${key} `))) wait.current = setTimeout(() => give(recording, key), SEQUENCE_WAIT)
  }

  function remove(id: string, key: string) {
    onSave(changesOf({ ...keymap, [id]: keymap[id].filter((k) => k !== key) }))
    setSaid(`${label(id)} has ${keymap[id].length > 1 ? 'one key less' : 'no key now, only the palette runs it'}`)
  }

  /** Gives a shortcut its own keys back, taking them from any other that has them since. */
  function reset(id: string) {
    const next: Keymap = { ...keymap, [id]: DEFAULT_KEYMAP[id] }
    const taken = DEFAULT_KEYMAP[id].flatMap((key) => clashes(next, id, key).map((other) => [other, key] as const))
    for (const [other, key] of taken) next[other] = next[other].filter((k) => k !== key && !k.startsWith(`${key} `) && !key.startsWith(`${k} `))
    onSave(changesOf(next))
    setSaid(taken.length ? `${label(id)} has its own keys again, no longer ${[...new Set(taken.map(([o]) => label(o)))].join('’s or ')}’s` : '')
  }

  const words = filter.trim().toLowerCase()
  const shown = (id: string) => !words || label(id).toLowerCase().includes(words) || keymap[id].some((k) => spoken(k).toLowerCase() === words || k.toLowerCase() === words)
  const changed = Object.keys(changesOf(keymap)).length > 0

  return (
    <div className="key-settings">
      <h2>Shortcuts</h2>
      <Hint>
        Click a key to press another in its place, or + to add one; two keys one after the other, such as <kbd>G</kbd> <kbd>I</kbd>, make a sequence.{' '}
        <kbd>Esc</kbd> stops. ↑ ↓, ↵, <kbd>Esc</kbd> and <kbd>Tab</kbd> always do what they do, and the composer’s keys are the Mac’s.
      </Hint>
      <div className="key-tools">
        <input type="search" placeholder="Find a shortcut or a key" aria-label="Find a shortcut" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="ghost" disabled={!changed} onClick={() => (onSave({}), setSaid('Every shortcut has its own keys again'))}>
          Reset all
        </button>
      </div>
      <p className="key-said" role="status">
        {said}
      </p>
      <div ref={list}>
        {groups.map((group) => {
          const rows = SHORTCUTS.filter((s) => s.group === group && shown(s.id))
          if (!rows.length) return null
          return (
            <section key={group}>
              <h3>{group}</h3>
              {rows.map(({ id, label }) => {
                const here = recording?.id === id ? recording : null
                const waiting = (replacing?: string) => (here && here.replacing === replacing ? { 'data-recording': true, onKeyDown: onRecordKey, onBlur: () => setRecording(null) } : {})
                return (
                  <div key={id} className="key-row">
                    <span>{label}</span>
                    <div className="key-chips">
                      {keymap[id].map((key) => (
                        <span key={key} className="key-chip">
                          <button className="key" aria-label={`Change ${spoken(key)} for ${label}`} onClick={() => setRecording({ id, replacing: key })} {...waiting(key)}>
                            <kbd>{here?.replacing === key ? (here.first ? `${here.first} …` : 'Press keys') : key}</kbd>
                          </button>
                          <button className="icon small" aria-label={`Remove ${spoken(key)} from ${label}`} onClick={() => remove(id, key)}>
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                      <button className={here && !here.replacing ? 'key adding' : 'icon small'} aria-label={`Add a key to ${label}`} onClick={() => setRecording({ id })} {...waiting(undefined)}>
                        {here && !here.replacing ? <kbd>{here.first ? `${here.first} …` : 'Press keys'}</kbd> : <Plus size={13} />}
                      </button>
                      {!same(keymap[id], DEFAULT_KEYMAP[id]) && (
                        <button className="icon small" aria-label={`Reset ${label}`} title={`Back to ${DEFAULT_KEYMAP[id].join(', ') || 'no key'}`} onClick={() => reset(id)}>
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
