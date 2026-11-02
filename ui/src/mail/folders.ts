import type { Account, Folder } from '../api'
import { phrase, t } from '../i18n'
import { roleSearch } from '../../../server/mail/foldernames.ts'

// English names; `roleName` translates them.
export const ROLE_NAMES: Record<string, string> = {
  inbox: phrase('Inbox'),
  starred: phrase('Starred'),
  sent: phrase('Sent'),
  drafts: phrase('Drafts'),
  snoozed: phrase('Snoozed'),
  // Gmail's automatic importance sorting.
  important: phrase('Important'),
  archive: phrase('Done'),
  all: phrase('All mail'),
  spam: phrase('Spam'),
  trash: phrase('Trash'),
  // Outlook's folder where Teams keeps chats; listed among the user's own folders but not changeable.
  history: phrase('Conversation History'),
}

/** Folders Exchange creates in every mailbox under localized names, keyed by Graph's well-known name (the server's `builtIn`). */
const BUILT_IN_NAMES: Record<string, string> = {
  outbox: phrase('Outbox'),
  conversationhistory: phrase('Conversation History'),
  syncissues: phrase('Sync Issues'),
  conflicts: phrase('Conflicts'),
  localfailures: phrase('Local Failures'),
  serverfailures: phrase('Server Failures'),
  rssfeeds: phrase('RSS Feeds'),
  calendar: phrase('Calendar'),
  contacts: phrase('Contacts'),
  tasks: phrase('Tasks'),
  notes: phrase('Notes'),
  journal: phrase('Journal'),
}

/** A role's display name, translated; for example "Sent" for every account's sent folder. */
export const roleName = (role: string) => t(ROLE_NAMES[role] ?? role)
// Sidebar order of the role folders.
const ROLE_ORDER = ['inbox', 'starred', 'snoozed', 'important', 'drafts', 'sent', 'archive', 'all', 'spam', 'trash']

export { deletesForGood, GMAIL_OWN } from '../../../server/mail/foldernames.ts'

/** Whether the account has `role`: a folder with that role, or a search standing in for it (Gmail's Done). */
export const hasRole = (account: Account | undefined, list: Folder[] | undefined, role: string) =>
  roleSearch(account?.kind, role) !== null || Boolean(list?.some((f) => f.role === role))

/** A folder's display name: its role's name, Exchange's built-in folder name (translated), the owner for another user's shared inbox, else its own name. */
export const folderName = (f: Folder) =>
  f.role && ROLE_NAMES[f.role]
    ? roleName(f.role)
    : f.builtIn && BUILT_IN_NAMES[f.builtIn]
      ? t(BUILT_IN_NAMES[f.builtIn])
      : f.shared?.inbox && f.shared.owner
        ? f.shared.owner
        : f.name

/**
 * Whether the user may do `what` in a folder shared by another user, per its IMAP rights (RFC 4314): `seen` keep read
 * state, `flag` star, `move` take mail out (Done, Move, Delete, Snooze, Spam), `insert` put mail in, `create` make
 * subfolders, `change` rename, move or delete the folder. Always true for the user's own folders and when the server
 * reports no rights.
 */
export function mayIn(f: Folder | undefined, what: 'seen' | 'flag' | 'move' | 'insert' | 'create' | 'change') {
  const rights = f?.shared ? f.rights : null
  if (rights == null) return true
  const has = (letter: string) => rights.includes(letter)
  switch (what) {
    case 'seen':
      return has('s')
    case 'flag':
      return has('w')
    case 'insert':
      return has('i')
    case 'create':
      return has('k') || has('c')
    case 'change':
      return has('x') || has('c')
    // In RFC 2086, `d` covered both `t` and `e`.
    case 'move':
      return (has('t') || has('d')) && (has('e') || has('d'))
  }
}

/** Sorts `items` by their position in the saved `order`; items not in it keep their relative order at the end. */
export function inOrder<T>(items: T[], key: (item: T) => string, order: string[] = []): T[] {
  const at = (item: T) => {
    const i = order.indexOf(key(item))
    return i < 0 ? order.length : i
  }
  return [...items].sort((a, b) => at(a) - at(b))
}

/** `keys` with `from` moved to just before (or, with `after`, just after) `to`. */
export function moved(keys: string[], from: string, to: string, after: boolean): string[] {
  const rest = keys.filter((k) => k !== from)
  const at = rest.indexOf(to)
  if (at < 0) return keys
  return [...rest.slice(0, at + (after ? 1 : 0)), from, ...rest.slice(at + (after ? 1 : 0))]
}

/**
 * An account's folders in sidebar order, each with its depth and parent: role folders first, then the user's own by
 * name, nested under their parent folders. A folder whose parent is unlisted or has a role starts its own tree.
 * A user-defined `order` is kept among siblings.
 */
export function sidebarFolders(list: Folder[], order?: string[]): { folder: Folder; depth: number; parent: string | null }[] {
  const hasRole = (f: Folder) => !!f.role && ROLE_ORDER.includes(f.role)
  const roles = ROLE_ORDER.flatMap((role) => list.filter((f) => f.role === role))
  const byName = (a: Folder, b: Folder) => folderName(a).localeCompare(folderName(b), undefined, { numeric: true, sensitivity: 'base' })
  const treeOf = (folders: Folder[], first: Folder[]) => {
    const paths = new Set(folders.map((f) => f.path))
    const children = (parent: string | null) => folders.filter((f) => (parent === null ? !f.parent || !paths.has(f.parent) : f.parent === parent)).sort(byName)
    const tree = (siblings: Folder[], depth: number, parent: string | null): { folder: Folder; depth: number; parent: string | null }[] =>
      inOrder(siblings, (f) => f.path, order).flatMap((folder) => [
        { folder, depth, parent },
        ...(hasRole(folder) ? [] : tree(children(folder.path), depth + 1, folder.path)),
      ])
    return tree([...first, ...children(null)], 0, null)
  }
  // Shared folders come last, each owner's under their inbox when that is shared too.
  return [...treeOf(list.filter((f) => !hasRole(f) && !f.shared), roles), ...treeOf(list.filter((f) => f.shared), [])]
}
