/** Where a shortcut works: the list of mail, a conversation being read, the calendar, Tasks or People. */
export type Place = 'list' | 'reading' | 'calendar' | 'tasks' | 'people'
export type Shortcut = { id: string; label: string; group: string; places: Place[]; keys: string[] }
/** The keys of every shortcut, by its ID. */
export type Keymap = Record<string, string[]>

/** Every shortcut, with its default keys on a Mac. Those without any run only from the palette until they are given one. */
export const SHORTCUTS: Shortcut[]
/** The keys that always do what they do, beside the shortcuts, and cannot be given to one. */
export const FIXED: Record<Place, Record<string, string>>
/** Every shortcut's keys on a Mac, or off one: the defaults, and the changes in `changed`. */
export function keymap(changed: Keymap | undefined, onMac: boolean): Keymap
export const byId: Map<string, Shortcut>
/** The other shortcuts that `key` would clash with, given to `id`: in a place they share, the same key or one starting it. */
export function clashes(keymap: Keymap, id: string, key: string): string[]
/** The shortcut `key` runs in `place`, or "sequence" when it starts one and the next key says which. */
export function lookup(keymap: Keymap, key: string, place: Place): string | 'sequence' | undefined
/** Whether a key has ⌘ or ⌃, so it can work with the cursor in a field. */
export function commanded(key: string): boolean
