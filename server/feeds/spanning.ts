import { phrase } from '../text/i18n.ts'

/** The feeds' folders that span every feed, before the user's own; their names are said by the window alone. */
export const SPANNING = [
  { path: 'INBOX', name: phrase('All feeds'), role: 'inbox' },
  { path: 'today', name: phrase('Today'), role: 'today' },
  { path: 'unread', name: phrase('Unread'), role: 'unread' },
  { path: 'starred', name: phrase('Starred'), role: 'starred' },
]

/** Whether a feeds folder's path is one that spans every feed. */
export const spansAll = (path: string) => SPANNING.some((f) => f.path === path)

/** What the path of a folder the user groups feeds in starts with. */
export const FOLDER = 'folder:'
/** The path of the folder of feeds named `name`. */
export const folderPath = (name: string) => FOLDER + name
