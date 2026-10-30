import { Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { has } from '../../../server/fold.js'
import { t, tx } from '../i18n'
import { byId, clashes, commanded, SHORTCUTS, type Keymap } from '../../../server/keys.js'
import { DEFAULT_KEYMAP, keymapOf, keyOf, refused, shown as asShown } from '../keys'
import { mac } from '../platform'
import { Hint } from '../components/Controls'
import { spoken } from '../components/Shortcuts'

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
  // The keys shortcuts took from others while Settings is open: whose they were, and who has them now, to give them back.
  const lent = useRef<{ key: string; from: string; to: string }[]>([])
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => () => clearTimeout(wait.current), [])
  // The button now waiting for keys takes them.
  useEffect(() => {
    if (recording && !recording.first) list.current?.querySelector<HTMLElement>('[data-recording]')?.focus()
  }, [recording])

  // In the language shown, as the list shows it and the filter finds it.
  const label = (id: string) => t(byId.get(id)?.label ?? id)
  /** Names as the sentences that take a key from them join them: “Star’s or Snooze’s”. */
  const either = (ids: string[]) => ids.map(label).join(t('’s or '))

  /** Takes `key` from the shortcuts it clashes with in `next`, as `id` takes it, and remembers whose it was. */
  function take(next: Keymap, id: string, key: string) {
    const others = clashes(next, id, key)
    for (const other of others) {
      const lost = next[other].filter((k) => k === key || k.startsWith(`${key} `) || key.startsWith(`${k} `))
      next[other] = next[other].filter((k) => !lost.includes(k))
      lent.current.push(...lost.map((k) => ({ key: k, from: other, to: id })))
    }
    return others
  }

  /** Gives back the keys `id` has let go of (`dropped`) to those it took them from, where nothing else has them now. */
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

  /** What is said of the shortcuts that got a key back. */
  const gotBack = (ids: string[]) => (ids.length ? t('{others}’s key is back', { others: either(ids) }) : '')

  /** Gives `key` to the shortcut being recorded, in place of the key it replaces, and takes it from any it clashes with. */
  function give({ id, replacing }: Recording, key: string) {
    setRecording(null)
    const why = refused(key)
    if (why) return setSaid(why)
    const mine = keymap[id] ?? []
    if (mine.includes(key) && key !== replacing) return setSaid(t('{key} is already {name}’s', { key: spoken(key), name: label(id) }))
    const next: Keymap = { ...keymap }
    const others = take(next, id, key)
    next[id] = replacing ? mine.map((k) => (k === replacing ? key : k)) : [...mine, key]
    // A key it let go of for this one goes back to whom it was taken from.
    const back = replacing ? giveBack(next, id, [replacing]) : []
    onSave(changesOf(next))
    setSaid([others.length ? t('{key} is {name}’s now, no longer {others}’s', { key: spoken(key), name: label(id), others: either(others) }) : '', gotBack(back)].filter(Boolean).join(' '))
  }

  function onRecordKey(e: KeyboardEvent) {
    if (!recording) return
    // Nothing else hears a key meant for a shortcut, not even ⌘K or ⌘,.
    e.preventDefault()
    e.stopPropagation()
    clearTimeout(wait.current)
    if (e.key === 'Escape') return setRecording(null)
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
    const next: Keymap = { ...keymap, [id]: keymap[id].filter((k) => k !== key) }
    const back = giveBack(next, id, [key])
    onSave(changesOf(next))
    setSaid([keymap[id].length > 1 ? t('{name} has one key less', { name: label(id) }) : t('{name} has no key now, only the palette runs it', { name: label(id) }), gotBack(back)].filter(Boolean).join(' '))
  }

  /** Gives a shortcut its own keys back, taking them from any other that has them since. */
  function reset(id: string) {
    const next: Keymap = { ...keymap, [id]: DEFAULT_KEYMAP[id] }
    const taken = DEFAULT_KEYMAP[id].flatMap((key) => take(next, id, key))
    const back = giveBack(next, id, keymap[id].filter((k) => !DEFAULT_KEYMAP[id].includes(k)))
    onSave(changesOf(next))
    setSaid([taken.length ? t('{name} has its own keys again, no longer {others}’s', { name: label(id), others: either([...new Set(taken)]) }) : '', gotBack(back)].filter(Boolean).join(' '))
  }

  const words = filter.trim().toLowerCase()
  const shown = (id: string) => !words || has(label(id), words) || keymap[id].some((k) => spoken(k).toLowerCase() === words || k.toLowerCase() === words)
  const changed = Object.keys(changesOf(keymap)).length > 0

  return (
    <div className="key-settings">
      <h2>{t('Shortcuts')}</h2>
      <Hint>
        {tx('Click a key to replace it, or + to add one. Two keys in a row, like {first} {second}, make a sequence.', {
          first: <kbd key="first">G</kbd>,
          second: <kbd key="second">I</kbd>,
        })}{' '}
        {tx('{esc} stops.', { esc: <kbd key="esc">Esc</kbd> })}{' '}
        {mac
          ? tx('↑ ↓, ↵, {esc} and {tab} always do what they do, and the composer’s keys are the Mac’s.', { esc: <kbd key="esc">Esc</kbd>, tab: <kbd key="tab">Tab</kbd> })
          : tx('↑ ↓, ↵, {esc} and {tab} always do what they do, and the composer’s keys are the system’s.', { esc: <kbd key="esc">Esc</kbd>, tab: <kbd key="tab">Tab</kbd> })}
      </Hint>
      <div className="key-tools">
        <input type="search" placeholder={t('Find a shortcut or a key')} aria-label={t('Find a shortcut')} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="ghost" disabled={!changed} onClick={() => (onSave({}), setSaid(t('Every shortcut has its own keys again')))}>
          {t('Reset all')}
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
              <h3>{t(group)}</h3>
              {rows.map(({ id }) => {
                const name = label(id)
                const here = recording?.id === id ? recording : null
                const waiting = (replacing?: string) => (here && here.replacing === replacing ? { 'data-recording': true, onKeyDown: onRecordKey, onBlur: () => (clearTimeout(wait.current), setRecording(null)) } : {})
                return (
                  <div key={id} className="key-row">
                    <span>{name}</span>
                    <div className="key-chips">
                      {keymap[id].map((key) => (
                        <span key={key} className="key-chip">
                          <button className="key" aria-label={t('Change {key} for {name}', { key: spoken(key), name })} onClick={() => setRecording({ id, replacing: key })} {...waiting(key)}>
                            <kbd>{here?.replacing === key ? (here.first ? `${asShown(here.first)} …` : t('Press keys')) : asShown(key)}</kbd>
                          </button>
                          <button className="icon small" aria-label={t('Remove {key} from {name}', { key: spoken(key), name })} onClick={() => remove(id, key)}>
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                      <button className={here && !here.replacing ? 'key adding' : 'icon small'} aria-label={t('Add a key to {name}', { name })} onClick={() => setRecording({ id })} {...waiting(undefined)}>
                        {here && !here.replacing ? <kbd>{here.first ? `${asShown(here.first)} …` : t('Press keys')}</kbd> : <Plus size={13} />}
                      </button>
                      {!same(keymap[id], DEFAULT_KEYMAP[id]) && (
                        <button
                          className="icon small"
                          aria-label={t('Reset {name}', { name })}
                          title={DEFAULT_KEYMAP[id].length ? t('Back to {keys}', { keys: DEFAULT_KEYMAP[id].map((k) => asShown(k)).join(', ') }) : t('Back to no key')} onClick={() => reset(id)}>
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
