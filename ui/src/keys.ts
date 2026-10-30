import { createContext, useContext } from 'react'
import { phrase, t } from './i18n'
import { mac, system } from './platform'

/**
 * The keyboard shortcuts, and which keys each has. A key is written as it shows: the modifiers in the Mac's order, ⌃ ⌥ ⇧ ⌘,
 * then the key, a capital letter or the character typed, or a name such as Space or ←: "E", "⇧U", "⌘⌫", "#". Two
 * keys one after the other, such as "G I", are a sequence. Settings → Shortcuts changes them; what was changed is kept
 * in the settings as `keys`, by shortcut, and every other shortcut has its default.
 *
 * On Windows and Linux ⌘ is Ctrl and ⌃ the Windows or Super key, so a keymap means the same keys everywhere; `shown`
 * writes a key as the system says it, Ctrl+K for ⌘K.
 */

/** Where a shortcut works: the list of mail, a conversation being read, the calendar, Tasks or People. */
export type Place = 'list' | 'reading' | 'calendar' | 'tasks' | 'people'
export type Shortcut = { id: string; label: string; group: string; places: Place[]; keys: string[] }
/** The keys of every shortcut, by its ID. */
export type Keymap = Record<string, string[]>

const MAIL: Place[] = ['list', 'reading']
const ANYWHERE: Place[] = ['list', 'reading', 'calendar', 'tasks', 'people']
const shortcut = (group: string, places: Place[]) => (id: string, label: string, ...keys: string[]): Shortcut => ({ id, label, group, places, keys })

const move = shortcut(phrase('Move around'), MAIL)
const reading = shortcut(phrase('Move around'), ['reading'])
const anywhere = shortcut(phrase('Move around'), ANYWHERE)
const act = shortcut(phrase('Act'), MAIL)
const goTo = shortcut(phrase('Go to'), ANYWHERE)
const calendar = shortcut(phrase('Calendar'), ['calendar'])
const tasks = shortcut(phrase('Tasks'), ['tasks'])
const people = shortcut(phrase('People'), ['people'])
const more = shortcut(phrase('More'), MAIL)

// Their labels and groups are in English; `t` gives them in the language shown, where they show.
/** Every shortcut, with its default keys. Those without any run only from the palette until they are given one. */
export const SHORTCUTS: Shortcut[] = [
  move('next', phrase('Next'), 'J'),
  move('previous', phrase('Previous'), 'K'),
  shortcut(phrase('Move around'), ['list'])('open', phrase('Open'), 'O'),
  // With Settings → Appearance listing conversations with their messages.
  shortcut(phrase('Move around'), ['list'])('open-out', phrase('Show a conversation’s messages in the list'), '→'),
  shortcut(phrase('Move around'), ['list'])('fold-in', phrase('Hide a conversation’s messages in the list'), '←'),
  move('back', phrase('Back to the list'), 'U'),
  shortcut(phrase('Move around'), ['list'])('select', phrase('Select'), 'X'),
  shortcut(phrase('Move around'), ['list'])('select-next', phrase('Select the next too'), '⇧J'),
  shortcut(phrase('Move around'), ['list'])('select-previous', phrase('Select the previous too'), '⇧K'),
  shortcut(phrase('Move around'), ['list'])('select-all', phrase('Select all'), '⌘A'),
  reading('next-message', phrase('Next message, reading'), 'N'),
  reading('previous-message', phrase('Previous message, reading'), 'P'),
  reading('page-down', phrase('Page down, reading'), 'Space'),
  reading('page-up', phrase('Page up, reading'), '⇧Space'),
  reading('open-all', phrase('Open or fold all, reading'), 'O'),
  reading('recipients', phrase('Show all recipients, reading'), '⇧R'),
  reading('find-in', phrase('Find in the conversation, reading'), '⌘F'),
  // In Tasks and People, / searches what they list.
  shortcut(phrase('Move around'), ['list', 'reading', 'calendar'])('search', phrase('Search'), '/'),
  anywhere('palette', phrase('Commands and folders'), '⌘K'),
  // Ctrl with the Windows key is the system's, so it is Ctrl+Shift+S there.
  anywhere('sidebar', phrase('Show / hide the sidebar'), mac ? '⌃⌘S' : '⇧⌘S'),
  move('person-panel', phrase('Show / hide the person panel'), 'I'),
  move('person-into', phrase('Into the person panel, and out'), '⇧I'),
  move('person-previous', phrase('Previous person'), '['),
  move('person-next', phrase('Next person'), ']'),
  // . is for what is picked, as in Tasks and People; in the person panel, after ⇧I, it is for the person.
  move('person-menu', phrase('What to do with the person shown')),
  move('menu', phrase('What to do with a conversation'), '.'),
  move('day-panel', phrase('Show / hide the day'), 'D'),
  // The tabs of an inbox searches split: its own list, then each split, as ⇧⌘1 on go through each section's views.
  ...[
    phrase('Inbox tab'),
    phrase('Second tab'),
    phrase('Third tab'),
    phrase('Fourth tab'),
    phrase('Fifth tab'),
    phrase('Sixth tab'),
    phrase('Seventh tab'),
    phrase('Eighth tab'),
    phrase('Ninth tab'),
  ].map((label, i) => shortcut(phrase('Move around'), ['list'])(`split-${i + 1}`, label, `⇧⌘${i + 1}`)),
  anywhere('settings', phrase('Settings'), '⌘,'),
  // In the app: another window, and what shows in one of its own.
  anywhere('window-new', phrase('New window'), '⌘N'),
  anywhere('window-open', phrase('Open in a new window'), '⇧⌘O'),
  anywhere('shortcuts', phrase('Keyboard shortcuts'), '?'),

  act('done', phrase('Done (archive)'), 'E'),
  act('snooze', phrase('Snooze'), 'H'),
  act('delete', phrase('Delete'), '#', '⌘⌫'),
  act('star', phrase('Star'), 'S'),
  act('read', phrase('Mark read / unread'), '⇧U'),
  act('mute', phrase('Mute / unmute'), '⇧M'),
  act('move', phrase('Move to folder'), 'V'),
  act('label', phrase('Label (Gmail)'), 'L'),
  act('spam', phrase('Spam / not spam'), '!'),
  act('unsubscribe', phrase('Unsubscribe'), '⌘U'),
  act('browser', phrase('Open in the browser: a feed item’s page, or the page a message points to'), '⇧O'),
  shortcut(phrase('Act'), ANYWHERE)('undo', phrase('Undo'), 'Z', '⌘Z'),
  // In the calendar, C makes an event instead.
  act('compose', phrase('Compose'), 'C'),
  shortcut(phrase('Act'), ANYWHERE)('new-event', phrase('New event'), 'B'),
  shortcut(phrase('Act'), ANYWHERE)('new-task', phrase('New task'), '⇧T'),
  shortcut(phrase('Act'), ANYWHERE)('new-contact', phrase('New contact'), '⇧P'),
  act('task', phrase('Task from this conversation'), 'T'),
  shortcut(phrase('Act'), ANYWHERE)('compose-window', phrase('Compose in its own window'), '⇧C'),
  act('reply', phrase('Reply'), 'R'),
  act('reply-all', phrase('Reply all'), 'A'),
  act('reply-list', phrase('Reply to list'), '⇧L'),
  act('forward', phrase('Forward'), 'F'),
  act('forward-all', phrase('Forward the whole conversation'), '⇧F'),
  shortcut(phrase('Act'), ['reading'])('print', phrase('Print'), '⌘P'),
  act('ai', phrase('Ask AI: about the conversation, or all your mail'), '⌘J'),
  shortcut(phrase('Act'), ['reading'])('dictate-reply', phrase('Reply by voice'), '⌘D'),

  goTo('calendar', phrase('Calendar'), 'G C'),
  goTo('tasks', phrase('Tasks'), 'G K'),
  goTo('inbox', phrase('Inbox'), 'G I'),
  goTo('contacts', phrase('People'), 'G P'),
  goTo('feeds', phrase('Feeds'), 'G F'),
  // ⌘1 on: the sections in the rail's order, whichever are on.
  ...[phrase('First section'), phrase('Second section'), phrase('Third section'), phrase('Fourth section'), phrase('Fifth section')].map((label, i) =>
    goTo(`section-${i + 1}`, label, `⌘${i + 1}`),
  ),
  goTo('go-starred', phrase('Starred'), 'G S'),
  goTo('go-sent', phrase('Sent'), 'G T'),
  goTo('go-drafts', phrase('Drafts'), 'G D'),
  goTo('go-snoozed', phrase('Snoozed'), 'G H'),
  goTo('go-archive', phrase('Done'), 'G E'),
  goTo('go-all', phrase('All mail'), 'G A'),
  goTo('go-spam', phrase('Spam'), 'G !'),
  goTo('go-trash', phrase('Trash'), 'G #'),

  calendar('calendar-back', phrase('Back'), '←'),
  calendar('calendar-ahead', phrase('Ahead'), '→'),
  calendar('calendar-today', phrase('Today'), 'T'),
  calendar('calendar-next', phrase('Next event'), 'J'),
  calendar('calendar-previous', phrase('Previous event'), 'K'),
  calendar('calendar-open', phrase('Open an event'), 'O'),
  calendar('calendar-close', phrase('Close an event'), 'U'),
  calendar('calendar-day', phrase('Day'), 'D', '⇧⌘1'),
  calendar('calendar-week', phrase('Week'), 'W', '⇧⌘2'),
  calendar('calendar-month', phrase('Month'), 'M', '⇧⌘3'),
  calendar('calendar-agenda', phrase('Agenda'), 'A', '⇧⌘4'),
  calendar('calendar-new', phrase('New event'), 'C'),
  calendar('calendar-edit', phrase('Edit an event'), 'E'),
  calendar('calendar-delete', phrase('Delete an event'), '#', '⌘⌫'),
  calendar('calendar-duplicate', phrase('Duplicate an event'), '⌘D'),
  calendar('calendar-yes', phrase('Going: Yes'), 'Y'),
  calendar('calendar-maybe', phrase('Going: Maybe'), '⇧M'),
  calendar('calendar-no', phrase('Going: No'), 'N'),
  calendar('calendar-yes-quietly', phrase('Going: Yes, without telling the organizer'), '⌥Y'),
  calendar('calendar-maybe-quietly', phrase('Going: Maybe, without telling the organizer'), '⌥⇧M'),
  calendar('calendar-no-quietly', phrase('Going: No, without telling the organizer'), '⌥N'),

  tasks('task-next', phrase('Next task'), 'J'),
  tasks('task-previous', phrase('Previous task'), 'K'),
  tasks('task-open', phrase('Edit a task'), 'O'),
  tasks('task-done', phrase('Done / not done'), 'E'),
  tasks('task-select', phrase('Select a task'), 'X'),
  tasks('task-select-next', phrase('Select the next task too'), '⇧J'),
  tasks('task-select-previous', phrase('Select the previous task too'), '⇧K'),
  tasks('task-select-all', phrase('Select all tasks'), '⌘A'),
  tasks('task-due', phrase('When it is due'), 'H'),
  tasks('task-remind', phrase('When to remind'), '⇧H'),
  tasks('task-repeat', phrase('How it repeats'), 'R'),
  tasks('task-list', phrase('Move to another list'), 'V'),
  tasks('task-important', phrase('Star a task'), 'S', '!'),
  tasks('task-delete', phrase('Delete a task'), '#', '⌘⌫'),
  tasks('task-mail', phrase('Open its conversation'), '⇧O'),
  tasks('task-menu', phrase('What to do with a task'), '.'),
  tasks('task-close', phrase('Close a task'), 'U'),
  tasks('task-new', phrase('New task here'), 'C'),
  tasks('task-up', phrase('Move a task up'), '⌥↑'),
  tasks('task-down', phrase('Move a task down'), '⌥↓'),
  tasks('task-find', phrase('Search tasks'), '/'),
  // In the sidebar's order.
  tasks('tasks-today', phrase('Today'), '⇧⌘1'),
  tasks('tasks-upcoming', phrase('Upcoming'), '⇧⌘2'),
  tasks('tasks-anytime', phrase('Anytime'), '⇧⌘3'),
  tasks('tasks-starred', phrase('Starred'), '⇧⌘4'),
  tasks('tasks-done', phrase('Done'), '⇧⌘5'),
  tasks('tasks-lists', phrase('All lists'), '⇧⌘6'),

  people('people-next', phrase('Next person'), 'J'),
  people('people-previous', phrase('Previous person'), 'K'),
  people('people-open', phrase('All mail with them, or write to a group'), 'O'),
  people('people-new', phrase('New contact here, or write to those picked'), 'C'),
  people('people-menu', phrase('What to do with a person'), '.'),
  people('people-search', phrase('Search people'), '/'),
  people('people-select', phrase('Select a person'), 'X'),
  people('people-select-next', phrase('Select the next person too'), '⇧J'),
  people('people-select-previous', phrase('Select the previous person too'), '⇧K'),
  people('people-select-all', phrase('Select everyone listed'), '⌘A'),
  people('people-group', phrase('Add to a group, or add people to the group shown'), '⇧G'),
  people('people-edit', phrase('Edit a saved contact'), 'E'),
  people('people-remove', phrase('Take out of the group shown'), '⌫'),
  people('people-rename', phrase('Rename the group shown'), 'R'),
  people('people-order', phrase('Recent or A–Z'), '⇧O'),
  // In the sidebar's order.
  people('people-all', phrase('Everyone'), '⇧⌘1'),
  people('people-unanswered', phrase('Unanswered'), '⇧⌘2'),
  people('people-saved', phrase('Saved'), '⇧⌘3'),
  people('people-groups', phrase('Groups'), '⇧⌘4'),

  shortcut(phrase('More'), ANYWHERE)('refresh', phrase('Refresh'), '⌘R'),
  more('source', phrase('Show original'), '⌥⌘U'),
  more('save-search', phrase('Save this search'), '⌘S'),
  shortcut(phrase('More'), ['reading'])('save-pdf', phrase('Save as PDF')),
  shortcut(phrase('More'), ['reading'])('save-eml', phrase('Save as .eml')),
  // ⇧⌘S is the sidebar's on Windows and Linux, so Save all has no key there unless one is given it.
  shortcut(phrase('More'), ['reading'])('save-attachments', phrase('Save all attachments'), ...(mac ? ['⇧⌘S'] : [])),
  more('save-mbox', phrase('Save conversations as mbox')),
  more('import-mail', phrase('Import mail into this folder')),
  more('export-folder', phrase('Export this folder as mbox')),
  shortcut(phrase('More'), ANYWHERE)('filters', phrase('Filters')),
  shortcut(phrase('More'), ANYWHERE)('autoreply', phrase('Auto-reply')),
  shortcut(phrase('More'), ANYWHERE)('new-folder', phrase('New folder')),
  shortcut(phrase('More'), ANYWHERE)('subscribe-calendar', phrase('Subscribe to a calendar')),
]

/** The keys that always do what they do, beside the shortcuts, and cannot be given to one. */
export const FIXED: Record<Place, Record<string, string>> = {
  list: { '↓': 'next', '↑': 'previous', '↵': 'open' },
  reading: { '↓': 'next', '↑': 'previous', '↵': 'open' },
  calendar: { '↓': 'calendar-next', '↑': 'calendar-previous', '↵': 'calendar-open' },
  tasks: { '↓': 'task-next', '↑': 'task-previous', '↵': 'task-open', Tab: 'task-step' },
  people: { '↓': 'people-next', '↑': 'people-previous', '↵': 'people-open' },
}
/**
 * Taken by the system or by Dispatch for good: Esc goes back or closes, Tab goes through the inboxes, ⌘+, ⌘− and ⌘0 zoom
 * (in `main.js`'s View menu), and the rest are the system's.
 */
const ZOOM = ['⌘+', '⌘=', '⌘-', '⌘0']
const RESERVED = new Set(['Esc', '↵', '↑', '↓', 'Tab', '⇧Tab', ...ZOOM, '⌘Q', '⌘W', '⌘H', '⌥⌘H', '⌘M', '⌘C', '⌘V', '⌘X', '⌘Tab', '⌘`', '⌘Space', ...(mac ? [] : ['⌥F4', '⇧⌘Tab'])])

/** Why a key cannot be a shortcut, or undefined if it can. In a sequence, any of its keys may be the one. */
export function refused(key: string): string | undefined {
  const first = key.split(' ').find((k) => RESERVED.has(k))
  if (!first) return
  const vars = { key: shown(first) }
  if (first === 'Esc' || first === '↵' || first === '↑' || first === '↓' || first === 'Tab' || first === '⇧Tab' || ZOOM.includes(first)) return t('{key} always does what it does', vars)
  return mac ? t('{key} is the Mac’s', vars) : t('{key} is the system’s', vars)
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
 * character keyboards type with it, such as [ on a German one, is that character; with a letter, the letter. Off the
 * Mac, Ctrl is ⌘ and the Windows or Super key ⌃, and AltGr, which Windows reports as Ctrl and Alt, types as ⌥ does.
 */
export function keyOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & Partial<Pick<KeyboardEvent, 'getModifierState'>>, onMac = mac): string | null {
  const letter = /^Key([A-Z])$/.exec(e.code ?? '')
  const digit = /^Digit(\d)$/.exec(e.code ?? '')
  // ⌥ with some letters starts an accent on a Mac, ⌥U ¨ for one, which the key then reports as Dead.
  if (!e.key || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'Unidentified'].includes(e.key) || (e.key === 'Dead' && !(e.altKey && letter))) return null
  let key: string
  let shift = e.shiftKey
  let alt = e.altKey
  let command = onMac ? e.metaKey : e.ctrlKey
  const control = onMac ? e.ctrlKey : e.metaKey
  if (NAMES[e.key]) key = NAMES[e.key]
  else if (e.key === 'Dead') key = letter![1]
  else if (/^[a-z]$/i.test(e.key)) {
    key = e.key.toUpperCase()
    // A capital is ⇧'s, unless Caps Lock made it: that sends 'J' with ⇧ up for the J key, and J is still J.
    shift ||= e.key !== e.key.toLowerCase() && !(e.getModifierState?.('CapsLock') ?? false)
  } else if (/^F\d+$/.test(e.key)) key = e.key
  else if (alt && /^[\x21-\x7e]$/.test(e.key) && !/^[a-z\d]$/i.test(e.key)) {
    key = e.key
    alt = shift = false
    if (!onMac) command = false
  } else if (alt && letter) key = letter[1]
  else if ((alt || e.metaKey || e.ctrlKey) && digit) key = digit[1]
  // A letter of another script, such as Cyrillic, is the Latin letter its key has.
  else if (letter && /^\p{L}$/u.test(e.key)) key = letter[1]
  else if (e.key.length === 1) {
    key = e.key
    shift = false
  } else return null
  return `${control ? '⌃' : ''}${alt ? '⌥' : ''}${shift ? '⇧' : ''}${command ? '⌘' : ''}${key}`
}

const WORDS: Record<string, string> = { '↵': 'Enter', '⌫': 'Backspace', '⌦': 'Delete' }

/**
 * Keys written as this system says them, in a hint or in words such as "⌘K → New folder": on a Mac as they are, else
 * with Ctrl, Alt, Shift and the Windows or Super key before the key, "Ctrl+Shift+S" for "⇧⌘S".
 */
export function shown(text: string, on = system): string {
  if (on === 'mac') return text
  return text.replace(/([⌃⌥⇧⌘]+)(Space|Tab|PageUp|PageDown|Home|End|Esc|F\d+|.)/gu, (_, mods: string, key: string) =>
    [mods.includes('⌘') && 'Ctrl', mods.includes('⌃') && (on === 'windows' ? 'Win' : 'Super'), mods.includes('⌥') && 'Alt', mods.includes('⇧') && 'Shift', WORDS[key] ?? key]
      .filter(Boolean)
      .join('+'),
  )
}

const ARIA: Record<string, string> = { '↵': 'Enter', '⌫': 'Backspace', '⌦': 'Delete', Esc: 'Escape', '↑': 'ArrowUp', '↓': 'ArrowDown', '←': 'ArrowLeft', '→': 'ArrowRight' }

/**
 * A key as aria-keyshortcuts has it, "Shift+U" for ⇧U and "Meta+Backspace" for ⌘⌫ (Control+Backspace off the Mac, where
 * Ctrl is ⌘). A sequence such as G I can't be said that way, so it gives undefined.
 */
export function ariaKey(key: string, onMac = mac): string | undefined {
  const m = /^([⌃⌥⇧⌘]*)(.+)$/u.exec(key)
  if (!m || key.includes(' ')) return
  const [, mods, name] = m
  const command = onMac ? 'Meta' : 'Control'
  const control = onMac ? 'Control' : 'Meta'
  return [mods.includes('⌃') && control, mods.includes('⌥') && 'Alt', mods.includes('⇧') && 'Shift', mods.includes('⌘') && command, ARIA[name] ?? name].filter(Boolean).join('+')
}

/**
 * ⌃ in place of ⌘, as keyboards other than the Mac's have it: ⌃K for ⌘K, or undefined for a key without ⌃ alone. Never on
 * a Mac, where ⌃ has the text fields' own keys (⌃K kills a line, ⌃N and ⌃P go down and up).
 */
export function asCommand(key: string, onMac = mac): string | undefined {
  if (onMac) return
  const m =/^⌃(⌥?⇧?)([^⌘].*)$/.exec(key)
  return m && !key.includes(' ') ? `${m[1]}⌘${m[2]}` : undefined
}

/** Whether a key has ⌘ or ⌃, so it can work with the cursor in a field. */
export const commanded = (key: string) => /[⌘⌃]/.test(key)

/** The keymap Dispatch runs with, for the hints beside buttons and in the palette. */
export const Keys = createContext<Keymap>(DEFAULT_KEYMAP)
/** A shortcut's first key, as a hint shows it, or undefined when it has none. */
export const useKey = () => {
  const keymap = useContext(Keys)
  return (id: string): string | undefined => {
    const key = keymap[id]?.[0]
    return key && shown(key)
  }
}

/** A button's title with its key, which the tooltip shows apart: "Done  E", or just "Done" with none. */
export const titled = (label: string, key: string | undefined) => (key ? `${label}  ${key}` : label)
