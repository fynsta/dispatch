// The keyboard shortcuts: which exist, where each works and its default keys. The window handles key presses
// (ui/src/keys.ts); the menu bar shows and forwards its commands' keys (desktop/menu.ts). A key is written as displayed:
// modifiers in the Mac's order (⌃ ⌥ ⇧ ⌘), then a capital letter, the typed character, or a name such as Space or ←:
// "E", "⇧U", "⌘⌫", "#". Two keys separated by a space ("G I") form a sequence. Settings → Shortcuts stores changes in
// the settings as `keys`, by shortcut id; unchanged shortcuts keep their defaults.
//
// On Windows and Linux ⌘ is Ctrl and ⌃ is the Windows/Super key, so a keymap means the same keys everywhere.
//
// Labels and groups are English, marked with `phrase` for the window's translation tests; only the window displays them.

import { phrase } from './text/i18n.ts'
import type { Switched } from './sections.ts'

/** Where a shortcut works: the mail list, a conversation being read, the calendar, Tasks or People. */
export type Place = 'list' | 'reading' | 'calendar' | 'tasks' | 'people'
/** `section`: the one it is for, whose switch in Settings → Sections turns it off too. */
export type Shortcut = { id: string; label: string; group: string; places: Place[]; keys: string[]; section?: Switched }
/** Keys by shortcut id. */
export type Keymap = Record<string, string[]>

const MAIL: Place[] = ['list', 'reading']
const ANYWHERE: Place[] = ['list', 'reading', 'calendar', 'tasks', 'people']
const shortcut =
  (group: string, places: Place[], section?: Switched) =>
  (id: string, label: string, ...keys: string[]): Shortcut => ({ id, label, group, places, keys, ...(section && { section }) })

const move = shortcut(phrase('Move around'), MAIL)
const inList = shortcut(phrase('Move around'), ['list'])
const reading = shortcut(phrase('Move around'), ['reading'])
const anywhere = shortcut(phrase('Move around'), ANYWHERE)
const act = shortcut(phrase('Act'), MAIL)
const actAnywhere = shortcut(phrase('Act'), ANYWHERE)
const actReading = shortcut(phrase('Act'), ['reading'])
const goTo = shortcut(phrase('Go to'), ANYWHERE)
const goToSection = (section: Switched) => shortcut(phrase('Go to'), ANYWHERE, section)
const calendar = shortcut(phrase('Calendar'), ['calendar'], 'calendar')
const tasks = shortcut(phrase('Tasks'), ['tasks'], 'tasks')
const people = shortcut(phrase('People'), ['people'], 'people')
const more = shortcut(phrase('More'), MAIL)
const moreAnywhere = shortcut(phrase('More'), ANYWHERE)
const moreReading = shortcut(phrase('More'), ['reading'])

/** Every shortcut with its default keys on a Mac (`OFF_MAC` lists the differences). Those without keys run only from the palette until given some. */
export const SHORTCUTS: Shortcut[] = [
  move('next', phrase('Next'), 'J'),
  move('previous', phrase('Previous'), 'K'),
  inList('open', phrase('Open'), 'O'),
  // For Settings → Appearance's option to list conversations with their messages.
  inList('open-out', phrase('Show a conversation’s messages in the list'), '→'),
  inList('fold-in', phrase('Hide a conversation’s messages in the list'), '←'),
  move('back', phrase('Back to the list'), 'U'),
  inList('select', phrase('Select'), 'X'),
  inList('select-next', phrase('Select the next too'), '⇧J'),
  inList('select-previous', phrase('Select the previous too'), '⇧K'),
  inList('select-all', phrase('Select all'), '⌘A'),
  reading('next-message', phrase('Next message, reading'), 'N'),
  reading('previous-message', phrase('Previous message, reading'), 'P'),
  reading('page-down', phrase('Page down, reading'), 'Space'),
  reading('page-up', phrase('Page up, reading'), '⇧Space'),
  reading('open-all', phrase('Open or fold all, reading'), 'O'),
  reading('recipients', phrase('Show all recipients, reading'), '⇧R'),
  reading('files', phrase('Go to the attachments, reading'), '⇧A'),
  reading('find-in', phrase('Find in the conversation, reading'), '⌘F'),
  // In Tasks and People, / searches their list (task-find, people-search).
  shortcut(phrase('Move around'), ['list', 'reading', 'calendar'])('search', phrase('Search'), '/'),
  anywhere('palette', phrase('Commands and folders'), '⌘K'),
  anywhere('sidebar', phrase('Show / hide the sidebar'), '⌃⌘S'),
  move('person-panel', phrase('Show / hide the person panel'), 'I'),
  move('person-into', phrase('Into the person panel, and out'), '⇧I'),
  move('person-previous', phrase('Previous person'), '['),
  move('person-next', phrase('Next person'), ']'),
  // . opens the menu for the picked item, as in Tasks and People; in the person panel (after ⇧I) it is for the person.
  move('person-menu', phrase('What to do with the person shown')),
  move('menu', phrase('What to do with a conversation'), '.'),
  shortcut(phrase('Move around'), MAIL, 'calendar')('day-panel', phrase('Show / hide the day'), 'D'),
  // The tabs of a split inbox: its own list, then each split. ⇧⌘1 and up switch views within each section.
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
  ].map((label, i) => inList(`split-${i + 1}`, label, `⇧⌘${i + 1}`)),
  anywhere('settings', phrase('Settings'), '⌘,'),
  // Desktop app only: windows.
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
  actAnywhere('undo', phrase('Undo'), 'Z', '⌘Z'),
  // In the calendar, C creates an event instead.
  act('compose', phrase('Compose'), 'C'),
  shortcut(phrase('Act'), ANYWHERE, 'calendar')('new-event', phrase('New event'), 'B'),
  shortcut(phrase('Act'), ANYWHERE, 'tasks')('new-task', phrase('New task'), '⇧T'),
  shortcut(phrase('Act'), ANYWHERE, 'people')('new-contact', phrase('New contact'), '⇧P'),
  shortcut(phrase('Act'), MAIL, 'tasks')('task', phrase('Task from this conversation'), 'T'),
  actAnywhere('compose-window', phrase('Compose in its own window'), '⇧C'),
  act('reply', phrase('Reply'), 'R'),
  act('reply-all', phrase('Reply all'), 'A'),
  act('reply-list', phrase('Reply to list'), '⇧L'),
  act('forward', phrase('Forward'), 'F'),
  act('forward-all', phrase('Forward the whole conversation'), '⇧F'),
  actReading('print', phrase('Print'), '⌘P'),
  act('ai', phrase('Ask AI: about the conversation, or all your mail'), '⌘J'),
  actReading('dictate-reply', phrase('Reply by voice'), '⌘D'),

  goTo('mail', phrase('Mail'), 'G M'),
  goToSection('calendar')('calendar', phrase('Calendar'), 'G C'),
  goToSection('tasks')('tasks', phrase('Tasks'), 'G K'),
  goTo('inbox', phrase('Inbox'), 'G I'),
  goToSection('people')('contacts', phrase('People'), 'G P'),
  goToSection('feeds')('feeds', phrase('Feeds'), 'G F'),
  // ⌘1 and up: the enabled sections in the rail's order.
  ...[phrase('First section'), phrase('Second section'), phrase('Third section'), phrase('Fourth section'), phrase('Fifth section')].map((label, i) =>
    goTo(`section-${i + 1}`, label, `⌘${i + 1}`),
  ),
  goTo('go-starred', phrase('Starred'), 'G S'),
  goTo('go-sent', phrase('Sent'), 'G T'),
  goTo('go-drafts', phrase('Drafts'), 'G D'),
  goTo('go-snoozed', phrase('Snoozed'), 'G H'),
  goTo('go-archive', phrase('Done'), 'G E'),
  goTo('go-all', phrase('All Mail'), 'G A'),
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
  calendar('calendar-move', phrase('Move an event to another calendar'), 'V'),
  calendar('calendar-menu', phrase('What to do with an event'), '.'),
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
  // In sidebar order.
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
  // In sidebar order.
  people('people-all', phrase('Everyone'), '⇧⌘1'),
  people('people-unanswered', phrase('Unanswered'), '⇧⌘2'),
  people('people-saved', phrase('Saved'), '⇧⌘3'),
  people('people-birthdays', phrase('Birthdays'), '⇧⌘4'),
  people('people-groups', phrase('Next group'), '⇧⌘5'),

  moreAnywhere('refresh', phrase('Refresh'), '⌘R'),
  more('source', phrase('Show original'), '⌥⌘U'),
  more('save-search', phrase('Save this search'), '⌘S'),
  moreReading('save-pdf', phrase('Save as PDF')),
  moreReading('save-eml', phrase('Save as .eml')),
  moreReading('save-attachments', phrase('Save all attachments'), '⇧⌘S'),
  more('save-mbox', phrase('Save conversations as mbox')),
  more('import-mail', phrase('Import mail into this folder')),
  more('export-folder', phrase('Export this folder as mbox')),
  moreAnywhere('filters', phrase('Filters')),
  moreAnywhere('autoreply', phrase('Auto-reply')),
  moreAnywhere('new-folder', phrase('New folder')),
  shortcut(phrase('More'), ANYWHERE, 'calendar')('subscribe-calendar', phrase('Subscribe to a calendar')),
]

/** The composer's keys, fixed like the editor's: the composer, its buttons, the tours and the shortcuts sheet read them here. */
export const COMPOSING = {
  send: '⌘↵',
  'send-done': '⌥⌘↵',
  'send-later': '⇧⌘↵',
  remind: '⇧⌘H',
  receipt: '⇧⌘R',
  sign: '⇧⌘S',
  encrypt: '⇧⌘E',
  protect: '⇧⌘L',
  'pop-out': '⇧⌘O',
  find: '⌘F',
  replace: '⌥⌘F',
  'find-next': '⌘G',
  'find-previous': '⇧⌘G',
  ai: '⌘J',
  dictate: '⌘D',
  'dictate-language': '⇧⌘D',
} as const

/** The editor's formatting keys, fixed too. */
export const EDITING = {
  bold: '⌘B',
  italic: '⌘I',
  strike: '⇧⌘X',
  code: '⌘E',
  link: '⌘K',
  bullets: '⇧⌘8',
  numbers: '⇧⌘7',
  quote: '⇧⌘9',
} as const

/** Fixed keys per place; they work alongside the shortcuts and can't be assigned to one. */
const FIXED: Record<Place, Record<string, string>> = {
  list: { '↓': 'next', '↑': 'previous', '↵': 'open' },
  reading: { '↓': 'next', '↑': 'previous', '↵': 'open' },
  calendar: { '↓': 'calendar-next', '↑': 'calendar-previous', '↵': 'calendar-open' },
  tasks: { '↓': 'task-next', '↑': 'task-previous', '↵': 'task-open' },
  people: { '↓': 'people-next', '↑': 'people-previous', '↵': 'people-open' },
}

/** Defaults that differ off the Mac: Ctrl+Windows is reserved by the system, so the sidebar uses Ctrl+Shift+S, which frees it from Save all (no default there). */
const OFF_MAC: Keymap = { sidebar: ['⇧⌘S'], 'save-attachments': [] }

/** An extension's command as a shortcut's ID: it has no key until one is given, and works anywhere. */
export const extensionShortcut = (extension: string, command: string) => `extension ${extension} ${command}`
export const isExtensionShortcut = (id: string) => id.startsWith('extension ')

/** Every shortcut's keys: the platform's defaults overridden by `changed`, and the keys given to extensions' commands. */
export function keymap(changed: Keymap = {}, onMac: boolean): Keymap {
  const defaults: Keymap = onMac ? {} : OFF_MAC
  const extensions = Object.entries(changed).filter(([id]) => isExtensionShortcut(id))
  return Object.fromEntries([...SHORTCUTS.map((s) => [s.id, changed[s.id] ?? defaults[s.id] ?? s.keys]), ...extensions])
}

type Modifier = '⌃' | '⌥' | '⇧' | '⌘'

/**
 * A key ("⇧⌘S") in words joined by `+` ("Shift+Ctrl+S"), for whoever reads it: `modifiers` names those held, in the
 * order written there, and `names` the keys not written as themselves, besides ↵, ⌫ and ⌦.
 */
export function spelledKey(key: string, modifiers: Record<Modifier, string>, names: Record<string, string> = {}) {
  const held = /^[⌃⌥⇧⌘]*/u.exec(key)![0]
  const rest = key.slice(held.length)
  const words: Record<string, string> = { '↵': 'Enter', '⌫': 'Backspace', '⌦': 'Delete', ...names }
  return [...Object.entries(modifiers).filter(([mod]) => held.includes(mod)).map(([, word]) => word), words[rest] ?? rest].join('+')
}

export const sameKeys = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i])

/** What `keymap` was given to make `all` from `defaults`: the shortcuts whose keys differ, which the settings store. */
export const changesOf = (all: Keymap, defaults: Keymap): Keymap => Object.fromEntries(Object.entries(all).filter(([id, keys]) => !sameKeys(keys, defaults[id] ?? [])))

export const byId: Map<string, Shortcut> = new Map(SHORTCUTS.map((s) => [s.id, s]))
const placesOf = (id: string) => byId.get(id)?.places ?? ANYWHERE
const overlap = (a: Place[], b: Place[]) => a.some((p) => b.includes(p))
/** Whether keys `a` and `b` clash: identical, or one starts the other's sequence. */
export const clash = (a: string, b: string): boolean => a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `)

/** The ids of other shortcuts that would clash if `id` were given `key`: same key or sequence start, in a shared place. */
export function clashes(keymap: Keymap, id: string, key: string): string[] {
  return Object.keys(keymap).filter((other) => other !== id && overlap(placesOf(other), placesOf(id)) && keymap[other].some((k) => clash(k, key)))
}

/** The id of the shortcut `key` runs in `place`, or "sequence" when it starts one and the next key decides. */
export function lookup(keymap: Keymap, key: string, place: Place): string | 'sequence' | undefined {
  let starts = false
  for (const [id, keys] of Object.entries(keymap)) {
    if (!placesOf(id).includes(place)) continue
    for (const k of keys) {
      if (k === key) return id
      if (k.startsWith(`${key} `)) starts = true
    }
  }
  return FIXED[place][key] ?? (starts ? 'sequence' : undefined)
}

/** Whether a key includes ⌘ or ⌃, which lets it work while a text field has focus. */
export const commanded = (key: string): boolean => /[⌘⌃]/.test(key)
