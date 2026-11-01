// The keyboard shortcuts: which there are, where each works and which keys it has. The window runs them as they are
// pressed (ui/src/keys.ts), and the menu bar shows and passes on those of its commands (desktop/menu.ts). A key is written
// as it shows: the modifiers in the Mac's order, ⌃ ⌥ ⇧ ⌘, then the key, a capital letter or the character typed, or a
// name such as Space or ←: "E", "⇧U", "⌘⌫", "#". Two keys one after the other, such as "G I", are a sequence. Settings →
// Shortcuts changes them; what was changed is kept in the settings as `keys`, by shortcut, and every other shortcut has
// its default.
//
// On Windows and Linux ⌘ is Ctrl and ⌃ the Windows or Super key, so a keymap means the same keys everywhere.
//
// Their labels and groups are English, marked with `phrase` for the window's translation tests; only the window says them.

const phrase = (text: string) => text

/** Where a shortcut works: the list of mail, a conversation being read, the calendar, Tasks or People. */
export type Place = 'list' | 'reading' | 'calendar' | 'tasks' | 'people'
export type Shortcut = { id: string; label: string; group: string; places: Place[]; keys: string[] }
/** The keys of every shortcut, by its ID. */
export type Keymap = Record<string, string[]>

const MAIL: Place[] = ['list', 'reading']
const ANYWHERE: Place[] = ['list', 'reading', 'calendar', 'tasks', 'people']
const shortcut =
  (group: string, places: Place[]) =>
  (id: string, label: string, ...keys: string[]): Shortcut => ({ id, label, group, places, keys })

const move = shortcut(phrase('Move around'), MAIL)
const reading = shortcut(phrase('Move around'), ['reading'])
const anywhere = shortcut(phrase('Move around'), ANYWHERE)
const act = shortcut(phrase('Act'), MAIL)
const goTo = shortcut(phrase('Go to'), ANYWHERE)
const calendar = shortcut(phrase('Calendar'), ['calendar'])
const tasks = shortcut(phrase('Tasks'), ['tasks'])
const people = shortcut(phrase('People'), ['people'])
const more = shortcut(phrase('More'), MAIL)

/**
 * Every shortcut, with its default keys on a Mac (`OFF_MAC` has the others'). Those without any run only from the palette
 * until they are given one.
 */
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
  anywhere('sidebar', phrase('Show / hide the sidebar'), '⌃⌘S'),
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
  people('people-birthdays', phrase('Birthdays'), '⇧⌘4'),
  people('people-groups', phrase('Next group'), '⇧⌘5'),

  shortcut(phrase('More'), ANYWHERE)('refresh', phrase('Refresh'), '⌘R'),
  more('source', phrase('Show original'), '⌥⌘U'),
  more('save-search', phrase('Save this search'), '⌘S'),
  shortcut(phrase('More'), ['reading'])('save-pdf', phrase('Save as PDF')),
  shortcut(phrase('More'), ['reading'])('save-eml', phrase('Save as .eml')),
  shortcut(phrase('More'), ['reading'])('save-attachments', phrase('Save all attachments'), '⇧⌘S'),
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
 * The defaults that differ off the Mac: Ctrl with the Windows key is the system's, so the sidebar is Ctrl+Shift+S there,
 * and Save all, whose key that is on a Mac, has none unless one is given it.
 */
const OFF_MAC: Keymap = { sidebar: ['⇧⌘S'], 'save-attachments': [] }

/** Every shortcut's keys on a Mac, or off one: the defaults, and the changes in `changed`. */
export function keymap(changed: Keymap = {}, onMac: boolean): Keymap {
  const defaults: Keymap = onMac ? {} : OFF_MAC
  return Object.fromEntries(SHORTCUTS.map((s) => [s.id, changed[s.id] ?? defaults[s.id] ?? s.keys]))
}

export const byId: Map<string, Shortcut> = new Map(SHORTCUTS.map((s) => [s.id, s]))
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

/** Whether a key has ⌘ or ⌃, so it can work with the cursor in a field. */
export const commanded = (key: string): boolean => /[⌘⌃]/.test(key)
