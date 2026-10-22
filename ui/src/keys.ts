import { createContext, useContext } from 'react'

/**
 * The keyboard shortcuts, and which keys each has. A key is written as it shows: the modifiers in the Mac's order, ⌃ ⌥ ⇧ ⌘,
 * then the key, a capital letter or the character typed, or a name such as Space or ←: "E", "⇧U", "⌘⌫", "#". Two
 * keys one after the other, such as "G I", are a sequence. Settings → Shortcuts changes them; what was changed is kept
 * in the settings as `keys`, by shortcut, and every other shortcut has its default.
 */

/** Where a shortcut works: the list of mail, a conversation being read, or the calendar. */
export type Place = 'list' | 'reading' | 'calendar'
export type Shortcut = { id: string; label: string; group: string; places: Place[]; keys: string[] }
/** The keys of every shortcut, by its ID. */
export type Keymap = Record<string, string[]>

const MAIL: Place[] = ['list', 'reading']
const ANYWHERE: Place[] = ['list', 'reading', 'calendar']
const shortcut = (group: string, places: Place[]) => (id: string, label: string, ...keys: string[]): Shortcut => ({ id, label, group, places, keys })

const move = shortcut('Move around', MAIL)
const reading = shortcut('Move around', ['reading'])
const anywhere = shortcut('Move around', ANYWHERE)
const act = shortcut('Act', MAIL)
const goTo = shortcut('Go to', ANYWHERE)
const calendar = shortcut('Calendar', ['calendar'])
const more = shortcut('More', MAIL)

/** Every shortcut, with its default keys. Those without any run only from the palette until they are given one. */
export const SHORTCUTS: Shortcut[] = [
  move('next', 'Next', 'J'),
  move('previous', 'Previous', 'K'),
  shortcut('Move around', ['list'])('open', 'Open', 'O'),
  move('back', 'Back to the list', 'U'),
  shortcut('Move around', ['list'])('select', 'Select', 'X'),
  shortcut('Move around', ['list'])('select-next', 'Select the next too', '⇧J'),
  shortcut('Move around', ['list'])('select-previous', 'Select the previous too', '⇧K'),
  shortcut('Move around', ['list'])('select-all', 'Select all', '⌘A'),
  reading('next-message', 'Next message, reading', 'N'),
  reading('previous-message', 'Previous message, reading', 'P'),
  reading('page-down', 'Page down, reading', 'Space'),
  reading('page-up', 'Page up, reading', '⇧Space'),
  reading('open-all', 'Open or fold all, reading', 'O'),
  anywhere('search', 'Search', '/'),
  anywhere('palette', 'Commands and folders', '⌘K'),
  anywhere('sidebar', 'Show / hide the sidebar', '⌃⌘S'),
  move('person-panel', 'Show / hide the person panel', 'I'),
  move('person-into', 'Into the person panel, and out', '⇧I'),
  move('person-previous', 'Previous person', '['),
  move('person-next', 'Next person', ']'),
  move('person-menu', 'What to do with the person shown', '.'),
  move('day-panel', 'Show / hide the day', 'D'),
  anywhere('settings', 'Settings', '⌘,'),
  anywhere('shortcuts', 'Keyboard shortcuts', '?'),

  act('done', 'Done (archive)', 'E'),
  act('snooze', 'Snooze', 'H'),
  act('delete', 'Delete', '#', '⌘⌫'),
  act('star', 'Star', 'S'),
  act('read', 'Mark read / unread', '⇧U'),
  act('mute', 'Mute / unmute', '⇧M'),
  act('move', 'Move to folder', 'V'),
  act('label', 'Label (Gmail)', 'L'),
  act('spam', 'Spam / not spam', '!'),
  act('unsubscribe', 'Unsubscribe', '⌘U'),
  shortcut('Act', ANYWHERE)('undo', 'Undo', 'Z', '⌘Z'),
  // In the calendar, C makes an event instead.
  act('compose', 'Compose', 'C'),
  shortcut('Act', ANYWHERE)('new-event', 'New event', 'B'),
  shortcut('Act', ANYWHERE)('compose-window', 'Compose in its own window', '⇧C'),
  act('reply', 'Reply', 'R'),
  act('reply-all', 'Reply all', 'A'),
  act('forward', 'Forward', 'F'),
  shortcut('Act', ['reading'])('print', 'Print', '⌘P'),
  act('ai', 'Ask AI: about the conversation, or all your mail', '⌘J'),

  goTo('calendar', 'Calendar', 'G C'),
  goTo('inbox', 'Inbox', 'G I'),
  goTo('contacts', 'People', 'G P'),
  goTo('go-starred', 'Starred', 'G S'),
  goTo('go-sent', 'Sent', 'G T'),
  goTo('go-drafts', 'Drafts', 'G D'),
  goTo('go-snoozed', 'Snoozed', 'G H'),
  goTo('go-archive', 'Done', 'G E'),
  goTo('go-all', 'All mail', 'G A'),
  goTo('go-spam', 'Spam', 'G !'),
  goTo('go-trash', 'Trash', 'G #'),

  calendar('calendar-back', 'Back', '←'),
  calendar('calendar-ahead', 'Ahead', '→'),
  calendar('calendar-today', 'Today', 'T'),
  calendar('calendar-next', 'Next event', 'J'),
  calendar('calendar-previous', 'Previous event', 'K'),
  calendar('calendar-open', 'Open an event', 'O'),
  calendar('calendar-close', 'Close an event', 'U'),
  calendar('calendar-day', 'Day', 'D', '⌘1'),
  calendar('calendar-week', 'Week', 'W', '⌘2'),
  calendar('calendar-agenda', 'Agenda', 'A', '⌘3'),
  calendar('calendar-new', 'New event', 'C'),
  calendar('calendar-edit', 'Edit an event', 'E'),
  calendar('calendar-delete', 'Delete an event', '#', '⌘⌫'),
  calendar('calendar-yes', 'Going: Yes', 'Y'),
  calendar('calendar-maybe', 'Going: Maybe', 'M'),
  calendar('calendar-no', 'Going: No', 'N'),

  shortcut('More', ANYWHERE)('refresh', 'Refresh', '⌘R'),
  more('source', 'Show original', '⌥⌘U'),
  shortcut('More', ['reading'])('save-pdf', 'Save as PDF'),
  shortcut('More', ANYWHERE)('filters', 'Filters'),
  shortcut('More', ANYWHERE)('autoreply', 'Auto-reply'),
  shortcut('More', ANYWHERE)('new-folder', 'New folder'),
  shortcut('More', ANYWHERE)('subscribe-calendar', 'Subscribe to a calendar'),
]

/** The keys that always do what they do, beside the shortcuts, and cannot be given to one. */
export const FIXED: Record<Place, Record<string, string>> = {
  list: { '↓': 'next', '↑': 'previous', '↵': 'open' },
  reading: { '↓': 'next', '↑': 'previous', '↵': 'open' },
  calendar: { '↓': 'calendar-next', '↑': 'calendar-previous', '↵': 'calendar-open' },
}
/** Taken by the Mac or by Dispatch for good: Esc goes back or closes, Tab goes through the inboxes, and the rest are the Mac's. */
const RESERVED = new Set(['Esc', '↵', '↑', '↓', 'Tab', '⇧Tab', '⌘Q', '⌘W', '⌘H', '⌥⌘H', '⌘M', '⌘C', '⌘V', '⌘X', '⌘Tab', '⌘`', '⌘Space'])

/** Why a key cannot be a shortcut, or undefined if it can. */
export function refused(key: string): string | undefined {
  const first = key.split(' ')[0]
  if (RESERVED.has(first)) return first === 'Esc' || first === '↵' || first === '↑' || first === '↓' || first.endsWith('Tab') ? `${first} always does what it does` : `${first} is the Mac’s`
}

/** Every shortcut's keys: the defaults, and the changes in `changed`. */
export function keymapOf(changed: Keymap = {}): Keymap {
  return Object.fromEntries(SHORTCUTS.map((s) => [s.id, changed[s.id] ?? s.keys]))
}

export const DEFAULT_KEYMAP = keymapOf()
export const byId = new Map(SHORTCUTS.map((s) => [s.id, s]))
const overlap = (a: Place[], b: Place[]) => a.some((p) => b.includes(p))
/** Whether pressing `a` and `b` would clash: the same keys, or one the start of the other's sequence. */
const clash = (a: string, b: string) => a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `)

/** The other shortcuts that `key` would clash with, given to `id`: in a place they share, the same key or one starting it. */
export function clashes(keymap: Keymap, id: string, key: string): string[] {
  const places = byId.get(id)?.places ?? ANYWHERE
  return SHORTCUTS.filter((s) => s.id !== id && overlap(s.places, places) && (keymap[s.id] ?? []).some((k) => clash(k, key))).map((s) => s.id)
}

/** The shortcut `key` runs in `place`, or "sequence" when it starts one and the next key says which. */
export function lookup(keymap: Keymap, key: string, place: Place): string | 'sequence' | undefined {
  let starts = false
  for (const s of SHORTCUTS) {
    if (!s.places.includes(place)) continue
    for (const k of keymap[s.id] ?? []) {
      if (k === key) return s.id
      if (k.startsWith(`${key} `)) starts = true
    }
  }
  return FIXED[place][key] ?? (starts ? 'sequence' : undefined)
}

const NAMES: Record<string, string> = {
  ' ': 'Space',
  Enter: '↵',
  Escape: 'Esc',
  Backspace: '⌫',
  Delete: '⌦',
  Tab: 'Tab',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Home: 'Home',
  End: 'End',
}

/**
 * The key a keydown is, written as a shortcut's are, or null for a modifier alone or a dead key. A letter is its capital,
 * with ⇧ when it was shifted; another character is what was typed, its ⇧ in it, so # is # on any keyboard. ⌥ with a
 * character keyboards type with it, such as [ on a German one, is that character; with a letter, the letter.
 */
export function keyOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): string | null {
  const letter = /^Key([A-Z])$/.exec(e.code ?? '')
  const digit = /^Digit(\d)$/.exec(e.code ?? '')
  // ⌥ with some letters starts an accent on a Mac, ⌥U ¨ for one, which the key then reports as Dead.
  if (!e.key || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'Unidentified'].includes(e.key) || (e.key === 'Dead' && !(e.altKey && letter))) return null
  let key: string
  let shift = e.shiftKey
  let alt = e.altKey
  if (NAMES[e.key]) key = NAMES[e.key]
  else if (e.key === 'Dead') key = letter![1]
  else if (/^[a-z]$/i.test(e.key)) {
    key = e.key.toUpperCase()
    shift ||= e.key !== e.key.toLowerCase()
  } else if (/^F\d+$/.test(e.key)) key = e.key
  else if (alt && /^[\x21-\x7e]$/.test(e.key) && !/^[a-z\d]$/i.test(e.key)) {
    key = e.key
    alt = shift = false
  } else if (alt && letter) key = letter[1]
  else if ((alt || e.metaKey || e.ctrlKey) && digit) key = digit[1]
  else if (e.key.length === 1) {
    key = e.key
    shift = false
  } else return null
  return `${e.ctrlKey ? '⌃' : ''}${alt ? '⌥' : ''}${shift ? '⇧' : ''}${e.metaKey ? '⌘' : ''}${key}`
}

/** ⌃ in place of ⌘, as keyboards other than the Mac's have it: ⌃K for ⌘K, or undefined for a key without ⌃ alone. */
export function asCommand(key: string): string | undefined {
  const m = /^⌃(⌥?⇧?)([^⌘].*)$/.exec(key)
  return m && !key.includes(' ') ? `${m[1]}⌘${m[2]}` : undefined
}

/** Whether a key has ⌘ or ⌃, so it can work with the cursor in a field. */
export const commanded = (key: string) => /[⌘⌃]/.test(key)

/** The keymap Dispatch runs with, for the hints beside buttons and in the palette. */
export const Keys = createContext<Keymap>(DEFAULT_KEYMAP)
/** A shortcut's first key, as a hint shows it, or undefined when it has none. */
export const useKey = () => {
  const keymap = useContext(Keys)
  return (id: string): string | undefined => keymap[id]?.[0]
}

/** A button's title with its key, which the tooltip shows apart: "Done  E", or just "Done" with none. */
export const titled = (label: string, key: string | undefined) => (key ? `${label}  ${key}` : label)
