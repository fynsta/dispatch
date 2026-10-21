import type { Folder } from './api'

export const ROLE_NAMES: Record<string, string> = {
  inbox: 'Inbox',
  starred: 'Starred',
  sent: 'Sent',
  drafts: 'Drafts',
  snoozed: 'Snoozed',
  archive: 'Done',
  all: 'All mail',
  spam: 'Spam',
  trash: 'Trash',
}
// The order the sidebar lists them in, as Gmail and Outlook do.
const ROLE_ORDER = ['inbox', 'starred', 'snoozed', 'drafts', 'sent', 'archive', 'all', 'spam', 'trash']

export const folderName = (f: Folder) => (f.role ? ROLE_NAMES[f.role] : f.name)

/**
 * An account's folders as the sidebar lists them: those with a role first, in their order, then the user's own by name,
 * each under the folder it is in, with how deep it is. A folder in one that isn't listed, or that has a role, starts a tree of its own.
 */
export function sidebarFolders(list: Folder[]): { folder: Folder; depth: number }[] {
  const roles = ROLE_ORDER.flatMap((role) => list.filter((f) => f.role === role)).map((folder) => ({ folder, depth: 0 }))
  const own = list.filter((f) => !f.role || !ROLE_ORDER.includes(f.role))
  const paths = new Set(own.map((f) => f.path))
  const byName = (a: Folder, b: Folder) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  const tree = (parent: string | null, depth: number): { folder: Folder; depth: number }[] =>
    own
      .filter((f) => (parent === null ? !f.parent || !paths.has(f.parent) : f.parent === parent))
      .sort(byName)
      .flatMap((folder) => [{ folder, depth }, ...tree(folder.path, depth + 1)])
  return [...roles, ...tree(null, 0)]
}
