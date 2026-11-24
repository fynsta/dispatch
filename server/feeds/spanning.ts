import { phrase } from '../text/i18n.ts'

export const SPANNING = [
  { path: 'INBOX', name: phrase('All feeds'), role: 'inbox' },
  { path: 'today', name: phrase('Today'), role: 'today' },
  { path: 'unread', name: phrase('Unread'), role: 'unread' },
  { path: 'starred', name: phrase('Starred'), role: 'starred' },
]

export const spansAll = (path: string) => SPANNING.some((f) => f.path === path)

export const FOLDER = 'folder:'
export const folderPath = (name: string) => FOLDER + name
